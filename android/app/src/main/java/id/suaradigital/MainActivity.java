package id.suaradigital;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.ViewGroup;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Menampilkan halaman yang dibundel di APK. Hanya /api/ yang menyentuh jaringan. */
public class MainActivity extends ComponentActivity {
    private static final String ORIGIN = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String HOME = ORIGIN + "/" + BuildConfig.START + "/index.html";
    private static final boolean IS_VERIFIER = BuildConfig.START.equals("verifier");

    private final ExecutorService network = Executors.newFixedThreadPool(4);
    private WebView web;
    private PermissionRequest cameraRequest;
    private ValueCallback<Uri[]> fileCallback;

    private final ActivityResultLauncher<String> askCamera =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), this::answerCamera);
    private final ActivityResultLauncher<String> pickImage =
            registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
                if (fileCallback != null) fileCallback.onReceiveValue(uri == null ? null : new Uri[]{uri});
                fileCallback = null;
            });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        EdgeToEdge.enable(this);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(true);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightNavigationBars(true);

        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.surface));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.surface));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Toast.makeText(this, "Perbarui Android System WebView untuk memakai aplikasi ini.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        WebViewCompat.addWebMessageListener(web, "NativeHttp", Collections.singleton(ORIGIN),
                (view, message, source, isMainFrame, reply) -> {
                    if (isMainFrame) network.execute(() -> handle(message.getData(), reply));
                });

        // Simpan ke galeri tanpa izin tambahan; tersedia sejak Android 10.
        if (!IS_VERIFIER) WebViewCompat.addWebMessageListener(web, "NativeImage", Collections.singleton(ORIGIN),
                (view, message, source, isMainFrame, reply) -> {
                    if (isMainFrame) network.execute(() -> {
                        String result = saveImage(message.getData()) ? "ok" : "gagal";
                        runOnUiThread(() -> reply.postMessage(result));
                    });
                });

        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!IS_VERIFIER && u.toString().startsWith(ORIGIN + "/verifier/")) openVerifier(u.getFragment());
                if (!IS_VERIFIER && u.toString().startsWith(ORIGIN + "/berkas/")) openBrowser(u.getPath());
                return !u.toString().startsWith(HOME); // tidak pernah membuka situs luar di sini
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean onlyCamera = request.getResources().length == 1
                        && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(request.getResources()[0]);
                if (!onlyCamera || !request.getOrigin().toString().startsWith(ORIGIN)) {
                    request.deny();
                    return;
                }
                cameraRequest = request;
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) answerCamera(true);
                else askCamera.launch(Manifest.permission.CAMERA);
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                String[] types = params.getAcceptTypes();
                pickImage.launch(types.length == 1 && !types[0].isEmpty() ? types[0] : "*/*");
                return true;
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript("!!window.onNativeBack?.()", handled -> {
                    if (!"true".equals(handled)) moveTaskToBack(true);
                });
            }
        });
        web.loadUrl(HOME + "?server=" + Uri.encode(BuildConfig.SERVER_URL) + fragment(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String f = fragment(intent);
        // Muat ulang agar papan pengumuman dan hasil selalu terbaru.
        if (!f.isEmpty()) web.loadUrl(HOME + "?t=" + System.currentTimeMillis() + f);
    }

    /** Hanya menerima bentuk fragmen yang dikenal dari tautan luar. */
    private static String fragment(Intent i) {
        Uri u = i.getData();
        String f = !IS_VERIFIER || u == null ? null : u.getFragment();
        return f != null && f.matches("hasil|[0-9a-fA-F]{64}") ? "#" + f : "";
    }

    /** Buka aplikasi Verifier; bila belum terpasang, versi webnya di browser. */
    private void openVerifier(String fragment) {
        String f = fragment == null ? "" : "#" + fragment;
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("suaradigital://verifier/" + f))
                .setPackage("id.suaradigital.verifier").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(i);
        } catch (android.content.ActivityNotFoundException e) {
            openBrowser("/verifier/" + f);
        }
    }

    private void openBrowser(String path) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SERVER_URL + path)));
        } catch (android.content.ActivityNotFoundException e) {
            Toast.makeText(this, "Tidak ada browser di perangkat ini.", Toast.LENGTH_LONG).show();
        }
    }

    private void answerCamera(boolean granted) {
        if (cameraRequest == null) return;
        if (granted) cameraRequest.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else cameraRequest.deny();
        cameraRequest = null;
    }

    private boolean saveImage(String data) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false;
        Uri uri = null;
        try {
            JSONObject in = new JSONObject(data);
            byte[] png = Base64.decode(in.getString("png"), Base64.DEFAULT);
            ContentValues v = new ContentValues();
            v.put(MediaStore.Images.Media.DISPLAY_NAME, in.getString("name"));
            v.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
            v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/SuaraDigital");
            uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) return false;
            try (OutputStream o = getContentResolver().openOutputStream(uri)) {
                o.write(png);
            }
            return true;
        } catch (JSONException | IOException | RuntimeException e) {
            if (uri != null) getContentResolver().delete(uri, null, null);
            return false;
        }
    }

    /** Teruskan satu permintaan API. status 0 berarti server tidak terjangkau. */
    private void handle(String data, JavaScriptReplyProxy reply) {
        JSONObject out = new JSONObject();
        try {
            JSONObject in = new JSONObject(data);
            out.put("id", in.getInt("id")).put("status", 0);
            String path = in.getString("path");
            if (path.startsWith("/api/")) request(in, path, out);
        } catch (JSONException | IOException ignored) {
            // status tetap 0
        }
        runOnUiThread(() -> reply.postMessage(out.toString()));
    }

    private static void request(JSONObject in, String path, JSONObject out) throws IOException, JSONException {
        HttpURLConnection c = (HttpURLConnection) new URL(BuildConfig.SERVER_URL + path).openConnection();
        try {
            c.setConnectTimeout(8000);
            c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod(in.getString("method"));
            if (!in.isNull("auth")) c.setRequestProperty("Authorization", in.getString("auth"));
            if (!in.isNull("undangan")) c.setRequestProperty("X-Kode-Undangan", in.getString("undangan"));
            if (!in.isNull("body")) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream o = c.getOutputStream()) {
                    o.write(in.getString("body").getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = c.getResponseCode();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream s = status < 400 ? c.getInputStream() : c.getErrorStream()) {
                byte[] b = new byte[16384];
                for (int n; s != null && (n = s.read(b)) > 0; ) buf.write(b, 0, n);
            }
            out.put("body", buf.toString("UTF-8")).put("status", status);
        } finally {
            c.disconnect();
        }
    }

    // Meneruskan status latar belakang ke halaman dan minta data disegarkan saat kembali.
    @Override
    protected void onStart() {
        super.onStart();
        if (web == null) return;
        web.onResume();
        web.evaluateJavascript("window.onAppResume?.()", null);
    }

    @Override
    protected void onStop() {
        if (web != null) web.onPause();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        network.shutdown();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
