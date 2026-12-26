package io.github.hinoto04.shinagaki;

import android.annotation.SuppressLint;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * The app's stand-in for browser tabs: pages of circle.ms, pixiv and X. One can be shown to the user (to
 * log in, or to open the favorites); the others stay behind the app's own page, where they still run.
 * The page readers of the extension (content/*.js) are put into circle.ms and X pages.
 */
final class SiteTabs {
    interface Reply {
        void done(Object value);

        void failed(String message);
    }

    interface Listener {
        void onTabEvent(JSONObject event);
    }

    private static final String DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36";

    private final class Tab {
        final int id;
        final WebView view;
        boolean loading = true;
        boolean desktop;
        final Map<Integer, Reply> waiting = new HashMap<>();

        Tab(int id, WebView view) {
            this.id = id;
            this.view = view;
        }

        void dropWaiting() {
            Map<Integer, Reply> old = new HashMap<>(waiting);
            waiting.clear();
            for (Reply r : old.values()) r.failed("The page was left before it answered.");
        }
    }

    private final MainActivity activity;
    private final Listener listener;
    private final Map<Integer, Tab> tabs = new HashMap<>();
    private final LinearLayout screen;
    private final FrameLayout front;
    private final FrameLayout behind;
    private final TextView address;
    private final TextView status;
    private final Button action;
    private final Button pageKind;
    private int lastTab;
    private int lastMessage;
    private Tab shown;

    /** behind: a container under the app's own page. Pages there count as visible, so their scripts keep running. */
    SiteTabs(MainActivity activity, FrameLayout behind, FrameLayout over, Listener listener) {
        this.activity = activity;
        this.behind = behind;
        this.listener = listener;

        screen = new LinearLayout(activity);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setBackgroundColor(Color.rgb(17, 26, 46));
        screen.setClickable(true);
        screen.setVisibility(View.GONE);

        LinearLayout bar = new LinearLayout(activity);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(8), dp(4), dp(8), dp(4));
        Button close = barButton(R.string.close);
        close.setOnClickListener(v -> closeShown());
        address = new TextView(activity);
        address.setTextColor(Color.WHITE);
        address.setTextSize(14);
        address.setSingleLine();
        address.setEllipsize(TextUtils.TruncateAt.START); // the end of a host name says whose page it is
        address.setPadding(dp(8), 0, dp(8), 0);
        pageKind = barButton(R.string.desktop_page);
        pageKind.setOnClickListener(v -> {
            if (shown == null) return;
            setDesktop(shown, !shown.desktop);
            shown.view.reload();
        });
        bar.addView(close);
        bar.addView(address, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.addView(pageKind);

        status = new TextView(activity);
        status.setTextColor(Color.WHITE);
        status.setTextSize(14);
        status.setPadding(dp(14), dp(2), dp(14), dp(8));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        front = new FrameLayout(activity);
        action = new Button(activity);
        action.setAllCaps(false);
        action.setTextSize(16);
        action.setTextColor(Color.WHITE);
        action.setBackgroundTintList(ColorStateList.valueOf(Color.rgb(37, 99, 235)));
        action.setOnClickListener(v -> {
            if (shown != null) send(event("action", shown));
        });

        screen.addView(bar);
        screen.addView(status);
        screen.addView(front, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        screen.addView(action, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)));
        over.addView(screen);
    }

    private Button barButton(int text) {
        Button b = new Button(activity, null, android.R.attr.borderlessButtonStyle);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setAllCaps(false);
        b.setMinimumWidth(0);
        b.setMinWidth(dp(48));
        return b;
    }

    private int dp(int v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }

    // ---------- what the collector can do with a tab ----------

    JSONObject create(String url, boolean desktop) throws JSONException {
        Tab tab = open(++lastTab);
        tabs.put(tab.id, tab);
        setDesktop(tab, desktop);
        behind.addView(tab.view);
        tab.view.loadUrl(checked(url));
        return describe(tab);
    }

    JSONObject get(int id) throws JSONException {
        return describe(find(id));
    }

    JSONObject update(int id, String url) throws JSONException {
        Tab tab = find(id);
        tab.loading = true;
        tab.view.loadUrl(checked(url));
        return describe(tab);
    }

    void remove(int id) {
        Tab tab = tabs.remove(id);
        if (tab == null) return;
        if (tab == shown) hide();
        tab.dropWaiting();
        ((ViewGroup) tab.view.getParent()).removeView(tab.view);
        tab.view.destroy();
    }

    /** Hand a message to the page reader. Fails when the page has none, like a browser does. */
    void message(int id, JSONObject message, Reply reply) {
        Tab tab = find(id);
        int n = ++lastMessage;
        tab.waiting.put(n, reply);
        tab.view.evaluateJavascript("window.__shinagaki ? (__shinagaki.deliver(" + n + "," + message + "), true) : false", got -> {
            if ("true".equals(got)) return;
            Reply r = tab.waiting.remove(n);
            if (r != null) r.failed("Could not establish connection. Receiving end does not exist.");
        });
    }

    void inject(int id, Reply reply) {
        Tab tab = find(id);
        String reader = readerFor(tab.view.getUrl());
        if (reader == null) reply.failed("Cannot access contents of the page.");
        else tab.view.evaluateJavascript(reader, got -> reply.done(null));
    }

    void show(int id, String actionLabel, String text) {
        Tab tab = find(id);
        if (shown != null && shown != tab) hide();
        if (shown == null) {
            behind.removeView(tab.view);
            front.addView(tab.view);
        }
        shown = tab;
        action.setText(actionLabel);
        action.setVisibility(actionLabel.isEmpty() ? View.GONE : View.VISIBLE);
        setStatus(text, false);
        showAddress(tab);
        screen.setVisibility(View.VISIBLE);
    }

    void setStatus(String text, boolean busy) {
        status.setText(text);
        status.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
        action.setEnabled(!busy);
        action.setAlpha(busy ? 0.4f : 1);
        pageKind.setEnabled(!busy);
    }

    void hide() {
        if (shown == null) return;
        front.removeView(shown.view);
        behind.addView(shown.view);
        shown = null;
        screen.setVisibility(View.GONE);
        activity.hideKeyboard();
    }

    /** Returns false when no page is shown. */
    boolean back() {
        if (shown == null) return false;
        if (shown.view.canGoBack()) shown.view.goBack();
        else closeShown();
        return true;
    }

    private void closeShown() {
        if (shown == null) return;
        Tab tab = shown;
        remove(tab.id);
        send(event("closed", tab));
    }

    // ---------- pages ----------

    @SuppressLint("SetJavaScriptEnabled")
    private Tab open(int id) {
        WebView view = new WebView(activity);
        Tab tab = new Tab(id, view);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true); // the sites sign in across their own hosts
        Set<String> readable = new HashSet<>();
        readable.add("https://*.circle.ms");
        readable.add("https://x.com");
        WebViewCompat.addWebMessageListener(view, "shinagakiPage", readable, (v, message, origin, isMainFrame, proxy) -> {
            if (isMainFrame && message.getData() != null) answered(tab, message.getData());
        });
        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                return !"https".equals(scheme) && !"http".equals(scheme); // no jumping into other apps
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) {
                tab.loading = true;
                tab.dropWaiting();
                showAddress(tab);
                send(event("tab", tab));
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                String reader = readerFor(url);
                if (reader != null) v.evaluateJavascript(reader, null);
                tab.loading = false;
                showAddress(tab);
                CookieManager.getInstance().flush();
                send(event("tab", tab));
            }

            @Override
            public void doUpdateVisitedHistory(WebView v, String url, boolean isReload) {
                showAddress(tab);
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                boolean wasShown = tab == shown;
                remove(tab.id);
                if (wasShown) send(event("closed", tab));
                return true;
            }
        });
        return tab;
    }

    private void setDesktop(Tab tab, boolean desktop) {
        tab.desktop = desktop;
        WebSettings s = tab.view.getSettings();
        String own = WebSettings.getDefaultUserAgent(activity);
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/([\\d.]+)").matcher(own);
        s.setUserAgentString(desktop ? String.format(DESKTOP, m.find() ? m.group(1) : "140.0.0.0") : own);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(desktop);
        pageKind.setText(desktop ? R.string.mobile_page : R.string.desktop_page);
    }

    private void showAddress(Tab tab) {
        if (tab != shown) return;
        String url = tab.view.getUrl();
        Uri uri = url == null ? Uri.EMPTY : Uri.parse(url);
        address.setText("https".equals(uri.getScheme()) ? uri.getHost() : url);
        pageKind.setText(tab.desktop ? R.string.mobile_page : R.string.desktop_page);
    }

    private static String checked(String url) {
        if (!url.startsWith("https://")) throw new IllegalArgumentException("Only https pages can be opened.");
        return url;
    }

    private Tab find(int id) {
        Tab tab = tabs.get(id);
        if (tab == null) throw new IllegalArgumentException("No tab with id: " + id + ".");
        return tab;
    }

    private JSONObject describe(Tab tab) throws JSONException {
        String url = tab.view.getUrl();
        return new JSONObject().put("id", tab.id).put("url", url == null ? "" : url).put("status", tab.loading ? "loading" : "complete");
    }

    private JSONObject event(String name, Tab tab) {
        try {
            return describe(tab).put("event", name);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void send(JSONObject event) {
        // Not from inside a page callback: the listener may close the page
        new Handler(Looper.getMainLooper()).post(() -> listener.onTabEvent(event));
    }

    private void answered(Tab tab, String data) {
        try {
            JSONObject m = new JSONObject(data);
            if (m.has("said")) {
                send(event("said", tab).put("message", m.getJSONObject("said")));
                return;
            }
            Reply reply = tab.waiting.remove(m.getInt("id"));
            if (reply != null) reply.done(m.opt("value"));
        } catch (JSONException e) {
            // Not from the page reader
        }
    }

    // ---------- page readers ----------

    private final Map<String, String> readers = new HashMap<>();

    /** The same pages as in the extension's manifest.json. */
    private String readerFor(String url) {
        Uri uri = url == null ? Uri.EMPTY : Uri.parse(url);
        String host = uri.getHost();
        if (host == null || !"https".equals(uri.getScheme())) return null;
        switch (host) {
            case "webcatalog.circle.ms":
            case "classic-webcatalog.circle.ms":
            case "webcatalog-free.circle.ms":
            case "myportal.circle.ms":
                return reader("content/goods.js", "content/circle-ms.js");
            case "x.com":
                return reader("content/x.js");
            default:
                return null;
        }
    }

    private String reader(String... files) {
        return readers.computeIfAbsent(files[files.length - 1], f -> {
            StringBuilder all = new StringBuilder();
            for (String file : files) all.append(asset(file)).append('\n');
            return asset("app/native/page-frame.js").replace("/* READER */", all);
        });
    }

    private String asset(String path) {
        try (InputStream in = activity.getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(path, e);
        }
    }
}
