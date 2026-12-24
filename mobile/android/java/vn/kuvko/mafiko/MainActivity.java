package vn.kuvko.mafiko;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/** Shows the MafiKO web release from the APK. Only the configured sign-in project can be contacted. */
public final class MainActivity extends Activity {
    /** Reserved by Google for in-app content. Changing it would orphan the user's ledger. */
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final int SAVE = 1, PICK = 2;

    private final Map<String, String> headers = new HashMap<>();
    private FrameLayout frame;
    private WebView web;
    /** Sign-in and sync host from the security policy of this build, or null when switched off. */
    private String cloudHost;
    private volatile String signInReturn = "";
    private byte[] pendingFile;
    private ValueCallback<Uri[]> pendingPick;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            JSONObject json = new JSONObject(new String(read("headers.json"), StandardCharsets.UTF_8));
            for (Iterator<String> keys = json.keys(); keys.hasNext();) { String key = keys.next(); headers.put(key, json.getString(key)); }
        } catch (Exception error) { throw new IllegalStateException("Security headers missing", error); }
        Matcher cloud = Pattern.compile("connect-src [^;]*https://([a-z0-9]{20}\\.supabase\\.co)(?=[ ;]|$)").matcher(String.valueOf(headers.get("Content-Security-Policy")));
        if (cloud.find()) cloudHost = cloud.group(1);
        boolean returning = receive(getIntent());
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        frame = new FrameLayout(this);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        paint(getColor(R.color.page), (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        openWeb(returning ? null : state);
        if (returning) web.loadUrl("https://" + HOST + "/welcome.html");
    }

    /** Keeps the address Google returned with. The page checks it against the sign-in it started. */
    private boolean receive(Intent intent) {
        Uri url = intent == null ? null : intent.getData();
        if (url == null || !"vn.kuvko.mafiko".equals(url.getScheme()) || !"signin".equals(url.getHost())) return false;
        signInReturn = url.toString();
        intent.setData(null);
        return true;
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (receive(intent)) web.evaluateJavascript("window.mafikoReturned&&window.mafikoReturned()", null);
    }

    private void openWeb(Bundle state) {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new LocalClient());
        web.setWebChromeClient(new Dialogs());
        // Safe to expose: only files from this APK are ever displayed.
        web.addJavascriptInterface(new Bridge(), "MafikoNative");
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private byte[] read(String path) throws IOException {
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private static String mime(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "webp": return "image/webp";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    private void paint(int color, boolean dark) {
        frame.setBackgroundColor(color);
        if (Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(color); getWindow().setNavigationBarColor(color); }
        int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(dark ? decor.getSystemUiVisibility() & ~light : decor.getSystemUiVisibility() | light);
    }

    private final class LocalClient extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            // Null lets the web view do the request itself; the page policy still applies.
            if (cloudHost != null && "https".equals(url.getScheme()) && cloudHost.equals(url.getHost()) && !request.isForMainFrame()) return null;
            if (!"https".equals(url.getScheme()) || !HOST.equals(url.getHost())) return reply(403, "Blocked", "text/plain", new byte[0]);
            String path = url.getPath() == null || url.getPath().equals("/") ? "/index.html" : url.getPath();
            if (path.contains("..")) return reply(404, "Not Found", "text/plain", new byte[0]);
            try {
                byte[] body = read("www" + path);
                if (path.endsWith(".html"))
                    body = new String(body, StandardCharsets.UTF_8).replaceFirst("<head>", "<head><script src=\"/native-bridge.js\"></script>").getBytes(StandardCharsets.UTF_8);
                return reply(200, "OK", mime(path), body);
            } catch (IOException missing) { return reply(404, "Not Found", "text/plain", new byte[0]); }
        }
        private WebResourceResponse reply(int code, String reason, String type, byte[] body) {
            return new WebResourceResponse(type, "utf-8", code, reason, code == 200 ? headers : Collections.<String, String>emptyMap(), new ByteArrayInputStream(body));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if ("https".equals(url.getScheme()) && HOST.equals(url.getHost())) return false;
            if ("https".equals(url.getScheme())) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, url)); } catch (RuntimeException none) { toast("Không mở được liên kết / Cannot open link"); }
            }
            return true;
        }
        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            frame.removeView(view);
            view.destroy();
            openWeb(null);
            return true;
        }
    }

    private final class Dialogs extends WebChromeClient {
        private AlertDialog.Builder dialog(String message, JsResult result) {
            return new AlertDialog.Builder(MainActivity.this).setMessage(message)
                .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm()).setOnCancelListener(d -> result.cancel());
        }
        @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) { dialog(message, result).show(); return true; }
        @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            dialog(message, result).setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel()).show();
            return true;
        }
        @Override public boolean onJsPrompt(WebView view, String url, String message, String initial, JsPromptResult result) { return false; }
        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingPick != null) pendingPick.onReceiveValue(null);
            pendingPick = callback;
            // File managers often mislabel .json and .csv; the app validates the content itself.
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try { startActivityForResult(intent, PICK); return true; }
            catch (RuntimeException none) { pendingPick = null; toast("Không mở được trình chọn file / No file picker"); return false; }
        }
    }

    private final class Bridge {
        @JavascriptInterface public void save(String name, String mime, String data) {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            runOnUiThread(() -> {
                pendingFile = bytes;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime.split(";")[0]).putExtra(Intent.EXTRA_TITLE, name.replaceAll("[\\\\/:*?\"<>|]", "-"));
                try { startActivityForResult(intent, SAVE); }
                catch (RuntimeException none) { pendingFile = null; toast("CHƯA LƯU FILE: máy không có trình quản lý file / NOT SAVED"); }
            });
        }
        @JavascriptInterface public void signIn(String address) {
            Uri url = Uri.parse(address);
            if (cloudHost == null || !"https".equals(url.getScheme()) || !cloudHost.equals(url.getAuthority()) || !"/auth/v1/authorize".equals(url.getPath())) return;
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, url)); } catch (RuntimeException none) { toast("Máy chưa có trình duyệt / No browser found"); }
            });
        }
        @JavascriptInterface public synchronized String takeSignIn() { String url = signInReturn; signInReturn = ""; return url; }
        @JavascriptInterface public void theme(String color, boolean dark) {
            int parsed = Color.parseColor(color);
            runOnUiThread(() -> paint(parsed, dark));
        }
    }

    @Override protected void onActivityResult(int request, int code, Intent data) {
        super.onActivityResult(request, code, data);
        Uri uri = code == RESULT_OK && data != null ? data.getData() : null;
        if (request == PICK && pendingPick != null) {
            pendingPick.onReceiveValue(uri == null ? null : new Uri[] {uri});
            pendingPick = null;
        }
        if (request == SAVE) {
            byte[] bytes = pendingFile;
            pendingFile = null;
            if (uri == null) { toast("CHƯA LƯU FILE / File NOT saved"); return; }
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                // Android can restart the app while the picker is open; never leave an empty "backup".
                if (bytes == null || out == null) throw new IOException("No data");
                out.write(bytes);
                toast("Đã lưu file / File saved");
            } catch (Exception failed) {
                try { DocumentsContract.deleteDocument(getContentResolver(), uri); } catch (Exception ignored) { }
                toast("LƯU FILE THẤT BẠI, hãy thử lại / NOT saved, try again");
            }
        }
    }

    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        setTheme(R.style.AppTheme); // Lets "system" mode in the page follow the new day/night setting.
    }
    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); web.saveState(state); }
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        web.evaluateJavascript("Boolean(window.mafikoBack&&window.mafikoBack())", closed -> {
            if ("true".equals(closed)) return;
            if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
        });
    }
}
