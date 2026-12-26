package io.github.hinoto04.shinagaki;

import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Loads what the collector asks for from the few sites it reads. A web page may not read other sites;
 * the app does it on the page's behalf, with the logins the user made in the app (see SiteTabs).
 */
final class SiteFetcher {
    private static final int MAX_REDIRECTS = 5;

    private final String userAgent;

    SiteFetcher(String userAgent) {
        this.userAgent = userAgent;
    }

    private static boolean isCircleMs(String host) {
        return host.equals("circle.ms") || host.endsWith(".circle.ms");
    }

    private static boolean isAllowed(Uri uri) {
        String host = uri.getHost();
        if (host == null || !"https".equals(uri.getScheme())) return false;
        return isCircleMs(host) || host.equals("www.pixiv.net") || host.equals("i.pximg.net") || host.equals("pbs.twimg.com");
    }

    /** Pictures need no login, so their servers get none. */
    private static boolean usesLogin(String host) {
        return isCircleMs(host) || host.equals("www.pixiv.net");
    }

    /** Null when the address is not one of the collector's sites. Runs outside the UI thread. */
    WebResourceResponse load(WebResourceRequest request) {
        if (request.isForMainFrame() || !"GET".equals(request.getMethod()) || !isAllowed(request.getUrl())) return null;
        try {
            return follow(request);
        } catch (IOException | RuntimeException e) {
            return answer("text/plain", "utf-8", 504, "Not reachable", request.getUrl().toString(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private WebResourceResponse follow(WebResourceRequest request) throws IOException {
        String accept = request.getRequestHeaders().get("Accept");
        Uri at = request.getUrl();
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(at.toString()).openConnection();
            c.setInstanceFollowRedirects(false); // every step is checked against the list above
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("User-Agent", userAgent);
            c.setRequestProperty("Accept", accept == null ? "*/*" : accept);
            c.setRequestProperty("Accept-Language", "ja,en;q=0.8,ko;q=0.6");
            String host = at.getHost();
            if (host.equals("i.pximg.net") || host.equals("www.pixiv.net")) c.setRequestProperty("Referer", "https://www.pixiv.net/");
            if (usesLogin(host)) {
                String cookies = CookieManager.getInstance().getCookie(at.toString());
                if (cookies != null) c.setRequestProperty("Cookie", cookies);
            }

            int code = c.getResponseCode();
            if (usesLogin(host)) keepCookies(at.toString(), c.getHeaderFields());
            if (code >= 300 && code < 400) {
                String to = c.getHeaderField("Location");
                c.disconnect();
                Uri next = to == null ? null : Uri.parse(new URL(new URL(at.toString()), to).toString());
                if (next == null || !isAllowed(next)) throw new IOException("Redirected elsewhere");
                at = next;
                continue;
            }
            InputStream body = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (body == null) body = new ByteArrayInputStream(new byte[0]);
            String type = c.getContentType() == null ? "application/octet-stream" : c.getContentType();
            String[] parts = type.split(";");
            String charset = null;
            for (String part : parts) {
                String p = part.trim();
                if (p.regionMatches(true, 0, "charset=", 0, 8)) charset = p.substring(8).replace("\"", "");
            }
            return answer(parts[0].trim(), charset, code, c.getResponseMessage(), at.toString(), body);
        }
        throw new IOException("Too many redirects");
    }

    private static void keepCookies(String url, Map<String, List<String>> headers) {
        for (Map.Entry<String, List<String>> h : headers.entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(h.getKey())) continue;
            for (String cookie : h.getValue()) CookieManager.getInstance().setCookie(url, cookie);
        }
    }

    private static WebResourceResponse answer(String type, String charset, int code, String reason, String finalUrl, InputStream body) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", MainActivity.ORIGIN);
        headers.put("Access-Control-Allow-Credentials", "true");
        headers.put("Access-Control-Expose-Headers", "X-Final-Url");
        headers.put("X-Final-Url", finalUrl);
        return new WebResourceResponse(type, charset, code, reason == null || reason.isEmpty() ? "Status " + code : reason, headers, body);
    }
}
