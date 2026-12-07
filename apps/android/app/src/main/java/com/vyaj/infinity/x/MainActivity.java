package com.vyaj.infinity.x;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;

/**
 * VYAJ INFINITY X Production Android Shell.
 * - FLAG_SECURE blocks screenshots and Recents thumbnail leaks.
 * - onPause() displays opaque Privacy Shield and locks JS session WITHOUT killing WebView.
 * - Hardware Android Keystore BiometricPrompt, FileProvider export/share, and WorkManager scheduler.
 */
public final class MainActivity extends AppCompatActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String ENTRY = "https://" + HOST + "/assets/index.html";
    private static final String WORK_NAME = "vyaj_periodic_backup_reminders_v1";

    private WebView webView;
    private View privacyShield;
    private WebViewAssetLoader loader;
    private long lastBackPressMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);

        FrameLayout root = new FrameLayout(this);
        webView = new WebView(this);
        privacyShield = new View(this);
        privacyShield.setBackgroundColor(Color.parseColor("#0F172A"));
        privacyShield.setVisibility(View.GONE);

        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.addView(privacyShield, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u != null && "https".equals(u.getScheme()) && HOST.equals(u.getHost())) {
                    WebResourceResponse res = loader.shouldInterceptRequest(u);
                    if (res != null) return res;
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                        Collections.singletonMap("Cache-Control", "no-store"),
                        new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8)));
                }
                return super.shouldInterceptRequest(v, req);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u == null) return true;
                String scheme = u.getScheme();
                if ("https".equals(scheme) && HOST.equals(u.getHost())) {
                    return false;
                }
                // Safe external handoff for explicit user click on tel: or WhatsApp links
                if ("tel".equals(scheme) || ("https".equals(scheme) && "wa.me".equals(u.getHost()))) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, u));
                    } catch (Exception ignored) {
                        Toast.makeText(MainActivity.this, "बाह्य अ‍ॅप उघडता आले नाही.", Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new NativeBridge(), "VyajNative");
        webView.loadUrl(ENTRY);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView == null) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                    "window.__vyajHandleBack ? window.__vyajHandleBack() : false",
                    result -> {
                        if ("true".equals(result)) return;
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(MainActivity.this, "बाहेर पडण्यासाठी पुन्हा Back दाबा", Toast.LENGTH_SHORT).show();
                        }
                    }
                );
            }
        });
    }

    @Override
    protected void onPause() {
        privacyShield.setVisibility(View.VISIBLE);
        if (webView != null) {
            webView.evaluateJavascript("window.__vyajNativePause && window.__vyajNativePause()", null);
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        privacyShield.setVisibility(View.GONE);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private void callbackJs(String reqId, boolean ok, String payload) {
        if (webView == null) return;
        String safeId = reqId.replaceAll("[^A-Za-z0-9_]", "");
        String safePayload = payload.replace("\\", "").replace("'", "").replace("\n", " ").replace("\r", "");
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                    "window.__vyajBiometricCallbacks && window.__vyajBiometricCallbacks['" + safeId + "'] && " +
                    "window.__vyajBiometricCallbacks['" + safeId + "'](" + ok + ",'" + safePayload + "')",
                    null
                );
            }
        });
    }

    final class NativeBridge {
        @JavascriptInterface
        public boolean isBiometricAvailable() {
            BiometricManager bm = BiometricManager.from(MainActivity.this);
            return bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        }

        @JavascriptInterface
        public boolean hasBiometricSecret() {
            return KeystoreSecretVault.hasEnrolledSecret(MainActivity.this);
        }

        @JavascriptInterface
        public boolean clearBiometricSecret() {
            return KeystoreSecretVault.clear(MainActivity.this);
        }

        @JavascriptInterface
        public void enrollBiometricSecret(String reqId, String secret) {
            if (secret == null || !secret.matches("^\\d{6}$")) {
                callbackJs(reqId, false, "PIN_FORMAT");
                return;
            }
            runOnUiThread(() -> {
                try {
                    Cipher cipher = KeystoreSecretVault.createEncryptCipher();
                    BiometricPrompt prompt = new BiometricPrompt(
                        MainActivity.this,
                        ContextCompat.getMainExecutor(MainActivity.this),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                try {
                                    Cipher authCipher = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : null;
                                    if (authCipher == null) throw new IllegalStateException("NO_CRYPTO_CIPHER");
                                    KeystoreSecretVault.saveEncrypted(MainActivity.this, authCipher, secret);
                                    callbackJs(reqId, true, "OK");
                                } catch (Exception e) {
                                    callbackJs(reqId, false, "KEYSTORE_SAVE_ERROR");
                                }
                            }

                            @Override
                            public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                                callbackJs(reqId, false, String.valueOf(msg));
                            }
                        }
                    );
                    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("VYAJ INFINITY X — Biometric सेटअप")
                        .setSubtitle("सुरक्षित अनलॉकसाठी Fingerprint / Face नोंदवा")
                        .setNegativeButtonText("रद्द करा")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .build();
                    prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
                } catch (Exception e) {
                    callbackJs(reqId, false, "BIOMETRIC_INIT_ERROR");
                }
            });
        }

        @JavascriptInterface
        public void promptBiometricUnlock(String reqId) {
            runOnUiThread(() -> {
                try {
                    Cipher cipher = KeystoreSecretVault.createDecryptCipher(MainActivity.this);
                    BiometricPrompt prompt = new BiometricPrompt(
                        MainActivity.this,
                        ContextCompat.getMainExecutor(MainActivity.this),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                try {
                                    Cipher authCipher = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : null;
                                    if (authCipher == null) throw new IllegalStateException("NO_CRYPTO_CIPHER");
                                    String pin = KeystoreSecretVault.decryptSaved(MainActivity.this, authCipher);
                                    callbackJs(reqId, true, pin);
                                } catch (Exception e) {
                                    callbackJs(reqId, false, "KEYSTORE_DECRYPT_ERROR");
                                }
                            }

                            @Override
                            public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                                callbackJs(reqId, false, String.valueOf(msg));
                            }
                        }
                    );
                    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("VYAJ INFINITY X अनलॉक")
                        .setSubtitle("Fingerprint / Face वापरा")
                        .setNegativeButtonText("PIN वापरा")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .build();
                    prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
                } catch (Exception e) {
                    callbackJs(reqId, false, "BIOMETRIC_UNLOCK_UNAVAILABLE");
                }
            });
        }

        @JavascriptInterface
        public boolean exportAndShareBase64(String fileName, String mimeType, String base64Data) {
            try {
                String safeName = fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                File dir = new File(getExternalFilesDir(null), "exports");
                if (!dir.exists() && !dir.mkdirs()) return false;
                File out = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(Base64.decode(base64Data, Base64.DEFAULT));
                }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", out);
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType(mimeType);
                share.putExtra(Intent.EXTRA_STREAM, uri);
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> startActivity(Intent.createChooser(share, "Share / Save " + safeName)));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String saveLocalBackupFile(String fileName, String base64Data) {
            try {
                String safeName = fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                File dir = new File(getExternalFilesDir(null), "VyajBackups");
                if (!dir.exists() && !dir.mkdirs()) return "";
                File out = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(Base64.decode(base64Data, Base64.DEFAULT));
                }
                return out.getAbsolutePath();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean scheduleWorkManager(int intervalHours, int pendingDueCount) {
            try {
                int safeHours = Math.max(1, Math.min(24, intervalHours));
                Data input = new Data.Builder()
                    .putInt(VyajReminderBackupWorker.KEY_DUE_COUNT, Math.max(0, pendingDueCount))
                    .build();
                PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(
                    VyajReminderBackupWorker.class,
                    safeHours,
                    TimeUnit.HOURS
                )
                    .setInputData(input)
                    .build();
                WorkManager.getInstance(MainActivity.this).enqueueUniquePeriodicWork(
                    WORK_NAME,
                    ExistingPeriodicWorkPolicy.UPDATE,
                    req
                );
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "1.0.0";
        }
    }
}
