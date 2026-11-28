package com.financemanager.mobile;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Fingerprint / face unlock. The app's data key is locked with a key inside the phone's secure
 * hardware that only works right after a successful strong biometric check. A new fingerprint
 * added to the phone makes that key unusable, so the app falls back to your PIN.
 */
@CapacitorPlugin(name = "Vault")
public class VaultPlugin extends Plugin {
    private static final String ALIAS = "fm_bio_v1";
    private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    @PluginMethod
    public void available(PluginCall call) {
        int s = BiometricManager.from(getContext()).canAuthenticate(AUTH);
        JSObject r = new JSObject();
        r.put("available", s == BiometricManager.BIOMETRIC_SUCCESS);
        r.put("enrolled", s != BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED);
        r.put("hasKey", hasKey());
        call.resolve(r);
    }

    /** Locks the given secret with the biometric key (asks for a fingerprint once). */
    @PluginMethod
    public void enable(PluginCall call) {
        String secret = call.getString("secret");
        if (secret == null) {
            call.reject("missing secret");
            return;
        }
        try {
            deleteKey();
            SecretKey k = createKey();
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, k);
            prompt(call, c, "Turn on fingerprint unlock", cipher -> {
                byte[] ct = cipher.doFinal(Base64.decode(secret, Base64.NO_WRAP));
                JSObject r = new JSObject();
                r.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
                r.put("ct", Base64.encodeToString(ct, Base64.NO_WRAP));
                return r;
            });
        } catch (Exception e) {
            call.reject("Couldn't set up fingerprint unlock: " + e.getMessage(), "FAILED");
        }
    }

    /** Asks for a fingerprint and gives back the secret. */
    @PluginMethod
    public void unlock(PluginCall call) {
        String iv = call.getString("iv"), ct = call.getString("ct");
        if (iv == null || ct == null || !hasKey()) {
            call.reject("Fingerprint unlock isn't set up", "NO_KEY");
            return;
        }
        try {
            SecretKey k = ((KeyStore.SecretKeyEntry) ks().getEntry(ALIAS, null)).getSecretKey();
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            prompt(call, c, "Unlock Finance", cipher -> {
                byte[] plain = cipher.doFinal(Base64.decode(ct, Base64.NO_WRAP));
                JSObject r = new JSObject();
                r.put("secret", Base64.encodeToString(plain, Base64.NO_WRAP));
                return r;
            });
        } catch (KeyPermanentlyInvalidatedException e) {
            deleteKey();
            call.reject("A fingerprint was added or removed on this phone, so use your PIN and turn fingerprint unlock on again.", "INVALIDATED");
        } catch (Exception e) {
            call.reject("Fingerprint unlock failed: " + e.getMessage(), "FAILED");
        }
    }

    @PluginMethod
    public void disable(PluginCall call) {
        deleteKey();
        call.resolve();
    }

    /** Hides the app's content from screenshots, screen recording and the recent-apps preview. */
    @PluginMethod
    public void secureScreen(PluginCall call) {
        boolean on = !Boolean.FALSE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        });
        call.resolve();
    }

    private interface Done {
        JSObject run(Cipher c) throws Exception;
    }

    private void prompt(PluginCall call, Cipher cipher, String title, Done done) {
        FragmentActivity act = getActivity();
        act.runOnUiThread(() -> {
            BiometricPrompt bp = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    try {
                        BiometricPrompt.CryptoObject co = result.getCryptoObject();
                        if (co == null || co.getCipher() == null) throw new IllegalStateException("no cipher");
                        call.resolve(done.run(co.getCipher()));
                    } catch (Exception e) {
                        call.reject("Fingerprint check didn't unlock the key", "FAILED");
                    }
                }

                @Override
                public void onAuthenticationError(int code, CharSequence msg) {
                    boolean cancel = code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_CANCELED;
                    call.reject(String.valueOf(msg), cancel ? "CANCELLED" : "ERROR_" + code);
                }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle("Your data stays encrypted on this phone")
                .setNegativeButtonText("Use PIN")
                .setAllowedAuthenticators(AUTH)
                .setConfirmationRequired(false)
                .build();
            bp.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
        });
    }

    private static KeyStore ks() throws Exception {
        KeyStore k = KeyStore.getInstance("AndroidKeyStore");
        k.load(null);
        return k;
    }

    private static boolean hasKey() {
        try {
            return ks().containsAlias(ALIAS);
        } catch (Exception e) {
            return false;
        }
    }

    private static void deleteKey() {
        try {
            ks().deleteEntry(ALIAS);
        } catch (Exception ignored) {
        }
    }

    private static SecretKey createKey() throws Exception {
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(b.build());
        return kg.generateKey();
    }
}
