package com.financelab.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    // FinanceLab na frente: o painel é o dono do microfone e o
    // rosto flutuante não grava junto (v20).
    static volatile boolean foreground = false;

    @Override
    public void onResume() {
        foreground = true;
        super.onResume();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MagnataNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Login salvo entre aberturas (Paulo, 29/12/2026): o WebView
        // precisa aceitar o cookie de sessão e gravá-lo em disco.
        // Senha nunca é guardada — só o cookie de sessão do servidor.
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        if (getBridge() != null && getBridge().getWebView() != null) {
            cookies.setAcceptThirdPartyCookies(getBridge().getWebView(), true);
            getBridge().getWebView().getSettings().setDomStorageEnabled(true);
            getBridge().getWebView().getSettings().setDatabaseEnabled(true);
        }
    }

    @Override
    public void onPause() {
        foreground = false;
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onStop() {
        CookieManager.getInstance().flush();
        super.onStop();
    }

    @Override
    public void onDestroy() {
        // Sair do app não pode deslogar (Paulo, v18): o cookie de
        // sessão vai para o disco também no fechamento, antes de o
        // Android matar o processo.
        CookieManager.getInstance().flush();
        super.onDestroy();
    }
}
