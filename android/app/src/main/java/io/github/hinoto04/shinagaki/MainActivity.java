package io.github.hinoto04.shinagaki;

import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Shows the phone app's page (app/index.html) and does for it what a web page cannot do by itself. */
public final class MainActivity extends ComponentActivity {
    static final String ORIGIN = "https://appassets.androidplatform.net";

    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private WebView page;
    private SiteTabs tabs;
    private JavaScriptReplyProxy port;
    private OutFile outFile;
    private SiteTabs.Reply savedReply;
    private ValueCallback<Uri[]> chosen;
    private ActivityResultLauncher<Intent> chooser;
    private ActivityResultLauncher<String> saver;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        chooser = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (chosen == null) return;
            chosen.onReceiveValue(result.getResultCode() == RESULT_OK ? picked(result.getData()) : null);
            chosen = null;
        });
        saver = registerForActivityResult(new ActivityResultContracts.CreateDocument("application/octet-stream"), this::saveTo);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        root = new FrameLayout(this);
        FrameLayout behind = new FrameLayout(this);
        FrameLayout over = new FrameLayout(this);
        page = new WebView(this);
        root.addView(behind);
        root.addView(page);
        root.addView(over);
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, all) -> {
            Insets in = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(in.left, in.top, in.right, in.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            page.loadData("Android System WebView를 업데이트한 뒤 다시 열어 주세요.", "text/plain; charset=utf-8", null);
            return;
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        tabs = new SiteTabs(this, behind, over, this::sendEvent);
        setUpPage();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (tabs.back()) return;
                if (page.canGoBack()) page.goBack();
                else moveTaskToBack(true); // not closed, so collecting is not cut off by accident
            }
        });
        page.loadUrl(ORIGIN + "/app/index.html");
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void setUpPage() {
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        page.setBackgroundColor(Color.TRANSPARENT);
        WebViewAssetLoader assets = new WebViewAssetLoader.Builder().addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        SiteFetcher sites = new SiteFetcher(WebSettings.getDefaultUserAgent(this));
        page.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                WebResourceResponse own = assets.shouldInterceptRequest(request.getUrl());
                return own != null ? own : sites.load(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri.toString().startsWith(ORIGIN + "/")) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException e) {
                        // No browser on this phone
                    }
                }
                return true;
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                recreate();
                return true;
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chosen != null) chosen.onReceiveValue(null);
                chosen = callback;
                boolean images = params.getAcceptTypes().length > 0;
                for (String type : params.getAcceptTypes()) images &= type.startsWith("image/");
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(images ? "image/*" : "*/*")
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    chooser.launch(pick);
                } catch (ActivityNotFoundException e) {
                    chosen = null;
                    return false;
                }
                return true;
            }
        });
        WebViewCompat.addWebMessageListener(page, "shinagakiShell", Collections.singleton(ORIGIN), (v, message, origin, isMainFrame, proxy) -> {
            if (!isMainFrame) return;
            port = proxy;
            asked(message.getData());
        });
    }

    private static Uri[] picked(Intent data) {
        if (data == null) return null;
        ClipData many = data.getClipData();
        if (many == null) return data.getData() == null ? null : new Uri[]{data.getData()};
        Uri[] uris = new Uri[many.getItemCount()];
        for (int i = 0; i < uris.length; i++) uris[i] = many.getItemAt(i).getUri();
        return uris;
    }

    // ---------- requests from the page (app/native/shell.js) ----------

    private void asked(String data) {
        try {
            JSONObject m = new JSONObject(data);
            int id = m.getInt("id");
            SiteTabs.Reply reply = new SiteTabs.Reply() {
                @Override
                public void done(Object value) {
                    answer(id, "value", value == null ? JSONObject.NULL : value);
                }

                @Override
                public void failed(String message) {
                    answer(id, "error", message);
                }
            };
            try {
                run(m, reply);
            } catch (JSONException | RuntimeException e) {
                reply.failed(String.valueOf(e.getMessage()));
            }
        } catch (JSONException e) {
            // Not a request
        }
    }

    private void answer(int id, String key, Object value) {
        try {
            port.postMessage(new JSONObject().put("id", id).put(key, value).toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void sendEvent(JSONObject event) {
        if (port != null) port.postMessage(event.toString());
    }

    private void run(JSONObject m, SiteTabs.Reply reply) throws JSONException {
        switch (m.getString("cmd")) {
            case "tab.create":
                reply.done(tabs.create(m.getString("url"), m.optBoolean("desktop")));
                break;
            case "tab.get":
                reply.done(tabs.get(m.getInt("tab")));
                break;
            case "tab.update":
                reply.done(tabs.update(m.getInt("tab"), m.getString("url")));
                break;
            case "tab.remove":
                tabs.remove(m.getInt("tab"));
                reply.done(null);
                break;
            case "tab.message":
                tabs.message(m.getInt("tab"), m.getJSONObject("message"), reply);
                break;
            case "tab.inject":
                tabs.inject(m.getInt("tab"), reply);
                break;
            case "tab.show":
                tabs.show(m.getInt("tab"), m.optString("action"), m.optString("text"));
                reply.done(null);
                break;
            case "tab.status":
                tabs.setStatus(m.optString("text"), m.optBoolean("busy"));
                reply.done(null);
                break;
            case "logins":
                reply.done(new JSONObject()
                        .put("pixiv", hasCookie("https://www.pixiv.net/", "PHPSESSID=\\d+_.*"))
                        .put("x", hasCookie("https://x.com/", "auth_token=.+")));
                break;
            case "awake":
                if (m.getBoolean("on")) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                reply.done(null);
                break;
            case "theme":
                boolean light = m.getBoolean("light");
                root.setBackgroundColor(Color.parseColor(m.getString("color")));
                WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), root);
                bars.setAppearanceLightStatusBars(light);
                bars.setAppearanceLightNavigationBars(light);
                reply.done(null);
                break;
            case "print":
                ((PrintManager) getSystemService(Context.PRINT_SERVICE)).print(m.getString("name"), page.createPrintDocumentAdapter(m.getString("name")), new PrintAttributes.Builder().build());
                reply.done(null);
                break;
            case "file.begin":
                String name = m.getString("name");
                inFiles(reply, () -> outFile = new OutFile(this, name));
                break;
            case "file.add":
                String part = m.getString("data");
                inFiles(reply, () -> outFile.add(part));
                break;
            case "file.send":
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType("application/octet-stream")
                        .putExtra(Intent.EXTRA_STREAM, outFile.shareable())
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(null, outFile.shareable()));
                startActivity(Intent.createChooser(send, null));
                reply.done(null);
                break;
            case "file.save":
                savedReply = reply;
                saver.launch(outFile.name());
                break;
            default:
                reply.failed("Unknown request");
        }
    }

    /** Only says whether the user is logged in; the page never gets to see a login. */
    private static boolean hasCookie(String url, String pattern) {
        String all = CookieManager.getInstance().getCookie(url);
        if (all == null) return false;
        for (String cookie : all.split(";")) if (cookie.trim().matches(pattern)) return true;
        return false;
    }

    private interface FileWork {
        void run() throws IOException;
    }

    private void inFiles(SiteTabs.Reply reply, FileWork work) {
        files.execute(() -> {
            String error = null;
            try {
                work.run();
            } catch (IOException | RuntimeException e) {
                error = String.valueOf(e.getMessage());
            }
            String message = error;
            runOnUiThread(() -> {
                if (message == null) reply.done(true);
                else reply.failed(message);
            });
        });
    }

    private void saveTo(Uri target) {
        SiteTabs.Reply reply = savedReply;
        savedReply = null;
        if (reply == null) return;
        if (target == null) reply.done(false);
        else inFiles(reply, () -> outFile.copyTo(target));
    }

    void hideKeyboard() {
        ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(root.getWindowToken(), 0);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        files.shutdown();
        page.destroy();
        super.onDestroy();
    }
}
