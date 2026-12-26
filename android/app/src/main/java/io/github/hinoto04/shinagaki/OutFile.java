package io.github.hinoto04.shinagaki;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** A file the page hands over in pieces, waiting to be sent to another app or saved. */
final class OutFile {
    private final Context context;
    private final File file;

    OutFile(Context context, String name) throws IOException {
        this.context = context;
        File dir = new File(context.getCacheDir(), "out");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("저장할 자리를 만들지 못했습니다.");
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete(); // the app's own copy of the file handed over before
        file = new File(dir, name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_"));
        if (!file.createNewFile()) throw new IOException("파일을 만들지 못했습니다.");
    }

    String name() {
        return file.getName();
    }

    void add(String base64) throws IOException {
        try (OutputStream out = new FileOutputStream(file, true)) {
            out.write(Base64.decode(base64, Base64.NO_WRAP));
        }
    }

    Uri shareable() {
        return FileProvider.getUriForFile(context, context.getPackageName() + ".files", file);
    }

    void copyTo(Uri target) throws IOException {
        try (InputStream in = new FileInputStream(file); OutputStream out = context.getContentResolver().openOutputStream(target, "wt")) {
            if (out == null) throw new IOException("저장할 곳을 열지 못했습니다.");
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
    }
}
