package io.github.dchwilk.artgallerytb;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;

// The gallery in a WebView, for Android TV, Fire TV, phones and tablets.
public class MainActivity extends Activity {
    // The app files are served under this https address, not file://, so the museums
    // see a normal origin. The host is the one Android reserves for this purpose.
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/app/index.html";
    // Android TVs report a high density, so a 1920x1080 TV would look like 960x540 to the page,
    // which then chooses its tablet layout. On TVs one CSS pixel is one screen pixel instead,
    // as on Samsung TVs, whatever resolution the TV gives the app.
    private static final String VIEWPORT = "width=device-width, initial-scale=1";
    private static final long HOLD_TO_EXIT_MS = 5000;

    private WebView web;
    private boolean tv;
    private String tvViewport;
    private boolean exiting;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Without this the TV starts its screensaver over the gallery after a while.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        UiModeManager uiMode = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        tv = uiMode != null && uiMode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
        DisplayMetrics screen = new DisplayMetrics();
        getWindowManager().getDefaultDisplay().getRealMetrics(screen);
        tvViewport = "width=" + Math.max(screen.widthPixels, screen.heightPixels);

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setUseWideViewPort(tv);
        settings.setLoadWithOverviewMode(tv);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        web.setBackgroundColor(0xFF000000);
        web.setWebViewClient(new AppClient(this));
        setContentView(web);
        web.requestFocus();
        if (state == null) web.loadUrl(START);
        else web.restoreState(state);
    }

    private static String mimeType(String path) {
        String name = path.toLowerCase();
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".js")) return "text/javascript";
        if (name.endsWith(".css")) return "text/css";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".svg")) return "image/svg+xml";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    // Serves the app files and keeps the WebView on the gallery's own page.
    // A static class: d8 from build-tools 34 fails on inner classes compiled by newer JDKs.
    static class AppClient extends WebViewClient {
        private final MainActivity activity;

        AppClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (!HOST.equals(request.getUrl().getHost())) return null;
            return activity.appFile(request.getUrl().getPath());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !HOST.equals(request.getUrl().getHost());
        }
    }

    WebResourceResponse appFile(String path) {
        if (path == null || path.contains("..")) return null;
        try {
            InputStream in = getAssets().open(path.substring(1));
            if (tv && path.equals("/app/index.html")) in = replace(in, VIEWPORT, tvViewport);
            return new WebResourceResponse(mimeType(path), null, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
        }
    }

    private static InputStream replace(InputStream in, String from, String to) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        for (int n; (n = in.read(buffer)) > 0; ) bytes.write(buffer, 0, n);
        in.close();
        Charset utf8 = Charset.forName("UTF-8");
        String html = new String(bytes.toByteArray(), utf8).replace(from, to);
        return new ByteArrayInputStream(html.getBytes(utf8));
    }

    // Back and the menu key open and close the menu, as Back does on Samsung TVs; the page sees
    // them as Escape when they are released. Holding Back for five seconds closes the app.
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (code != KeyEvent.KEYCODE_BACK && code != KeyEvent.KEYCODE_MENU) return super.dispatchKeyEvent(event);
        boolean held = event.getEventTime() - event.getDownTime() >= HOLD_TO_EXIT_MS;
        if (code == KeyEvent.KEYCODE_BACK && held && !exiting) {
            exiting = true;
            finishAndRemoveTask();
        } else if (event.getAction() == KeyEvent.ACTION_UP && !exiting) {
            sendEscape("keydown");
            sendEscape("keyup");
        }
        return true;
    }

    private void sendEscape(String type) {
        web.evaluateJavascript("document.dispatchEvent(new KeyboardEvent('" + type
                + "', { key: 'Escape', bubbles: true, cancelable: true }))", null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        // Phones: no status and navigation bars over the picture.
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.resumeTimers();
    }

    @Override
    protected void onPause() {
        web.onPause();
        web.pauseTimers();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
