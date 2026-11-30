package com.financemanager.mobile;

import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PayWatchPlugin.class);
        registerPlugin(VaultPlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(CloudPlugin.class);
        super.onCreate(savedInstanceState);
        /* no screenshots, screen recording or recent-apps preview of your finances */
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
}
