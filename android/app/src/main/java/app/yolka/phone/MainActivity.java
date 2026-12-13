package app.yolka.phone;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.core.content.FileProvider;

import java.io.File;

/**
 * «Ёлка фото» — оболочка вокруг страницы телефона учителя.
 * Вся работа (вырезание шарика, пароль, связь с доской) происходит на странице,
 * поэтому обновления сайта доходят до приложения сами, без новой сборки.
 * Приложению нужен только интернет: камера открывается системным приложением
 * «Камера», поэтому разрешение на камеру не требуется.
 */
public class MainActivity extends Activity {
    private static final String HOST = "684237911leo.github.io";
    private static final String HOME = "https://" + HOST + "/three/phone.html";
    private static final int REQ_FILE = 1001;
    private static final int BG = Color.parseColor("#22344F");

    private WebView web;
    private ValueCallback<Uri[]> chooserCallback;
    private boolean launchedCamera;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        clearShot();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        // с Android 15 окно рисуется под системными панелями: отступаем сами
        // (в том числе от клавиатуры, чтобы поле «код ёлки» не пряталось)
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                return WindowInsets.CONSUMED;
            }
            return insets;
        });

        web = new WebView(this);
        web.setBackgroundColor(BG);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                       // localStorage: код ёлки
        s.setAllowFileAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setBuiltInZoomControls(false);
        s.setSupportZoom(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if ("https".equals(u.getScheme()) && HOST.equals(u.getHost())) return false;
                if ("about".equals(u.getScheme())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;                                // чужие ссылки — в браузер
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (chooserCallback != null) chooserCallback.onReceiveValue(null);
                chooserCallback = callback;

                Intent camera = params.isCaptureEnabled() ? cameraIntent() : null;
                Intent launch = camera != null
                        ? camera
                        : Intent.createChooser(params.createIntent(), "Выберите фото");
                launchedCamera = camera != null;
                try {
                    startActivityForResult(launch, REQ_FILE);
                } catch (Exception e) {
                    chooserCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        if (state == null || web.getUrl() == null) web.loadUrl(HOME);
    }

    // ── Камера: снимок во временный файл приложения (в галерею не попадает) ──
    private File shotFile() {
        File dir = new File(getCacheDir(), "photos");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, "shot.jpg");
    }

    private void clearShot() {
        //noinspection ResultOfMethodCallIgnored
        shotFile().delete();
    }

    private Intent cameraIntent() {
        Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        if (i.resolveActivity(getPackageManager()) == null) return null;
        Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", shotFile());
        i.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        i.setClipData(ClipData.newRawUri("shot", uri));
        i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return i;
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_FILE || chooserCallback == null) return;
        Uri[] result = null;
        if (res == RESULT_OK) {
            File shot = shotFile();
            if (launchedCamera && shot.length() > 0) {
                result = new Uri[]{FileProvider.getUriForFile(this, getPackageName() + ".files", shot)};
            } else if (data != null && data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
        }
        chooserCallback.onReceiveValue(result);
        chooserCallback = null;
    }

    // ── Нет интернета ────────────────────────────────────────────────
    private void showOffline() {
        String html = "<meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<body style='margin:0;font-family:sans-serif;background:#eef3f8;color:#22344f;text-align:center;padding:48px 24px'>"
                + "<h2>Нет связи с интернетом</h2>"
                + "<p style='font-size:18px;line-height:1.4'>Включите интернет на телефоне и нажмите кнопку.</p>"
                + "<p><a href='" + HOME + "' style='display:inline-block;margin-top:12px;padding:20px 34px;"
                + "border-radius:18px;background:#2f6b45;color:#fff;font-size:22px;font-weight:600;text-decoration:none'>Повторить</a></p>";
        web.loadDataWithBaseURL(HOME, html, "text/html", "utf-8", null);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        clearShot();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
