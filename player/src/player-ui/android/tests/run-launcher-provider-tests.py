#!/usr/bin/env python3
"""Compile the real player adapter/client and run a dependency-free JVM contract harness.

Only Android framework calls are replaced with recording stubs. This is not a
device test or a substitute for the launcher's real-provider Robolectric tests.
Requires JDK 17+. All generated sources and classes stay in a temporary directory.
"""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET

BASE = Path(__file__).resolve().parent
SOURCE = BASE.parent / "app/src/main/java/com/sagiadinos/garlic/player/java"

STUBS = {
    "android/content/Context.java": """
package android.content;
import java.util.*;
public class Context {
  public ContentResolver resolver = new ContentResolver();
  public final List<Intent> broadcasts = new ArrayList<>();
  public final List<String> permissions = new ArrayList<>();
  public ContentResolver getContentResolver() { return resolver; }
  public void sendBroadcast(Intent intent) { broadcasts.add(intent); permissions.add(null); }
  public void sendBroadcast(Intent intent, String permission) {
    broadcasts.add(intent); permissions.add(permission);
  }
}
""",
    "android/content/ContentResolver.java": """
package android.content;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
public class ContentResolver {
  public Bundle call(Uri uri, String method, String argument, Bundle extras) {
    throw new UnsupportedOperationException();
  }
  public Cursor query(Uri uri, String[] projection, String selection,
      String[] selectionArgs, String sortOrder) { return null; }
}
""",
    "android/content/Intent.java": """
package android.content;
import java.util.*;
public class Intent {
  public static final int FLAG_INCLUDE_STOPPED_PACKAGES = 32;
  public final String action;
  public String packageName;
  public final Map<String,String> extras = new HashMap<>();
  public Intent(String action) { this.action = action; }
  public Intent setPackage(String name) { packageName = name; return this; }
  public Intent putExtra(String key, String value) { extras.put(key, value); return this; }
  public Intent addFlags(int flags) { return this; }
}
""",
    "android/database/Cursor.java": """
package android.database;
public interface Cursor extends AutoCloseable {
  boolean moveToFirst(); String getString(int index); void close();
}
""",
    "android/net/Uri.java": """
package android.net;
public final class Uri {
  private final String text;
  private Uri(String text) { this.text = text; }
  public static Uri parse(String text) { return new Uri(text); }
  public String toString() { return text; }
  public Builder buildUpon() { return new Builder(text); }
  public static final class Builder {
    private String text;
    public Builder(String text) { this.text = text; }
    public Builder appendPath(String path) { text += "/" + path; return this; }
    public Uri build() { return new Uri(text); }
  }
}
""",
    "android/os/Bundle.java": """
package android.os;
import java.util.*;
public final class Bundle {
  private final Map<String,Object> data = new HashMap<>();
  public void putString(String key, String value) { data.put(key, value); }
  public void putInt(String key, int value) { data.put(key, value); }
  public Object get(String key) { return data.get(key); }
  public String getString(String key) { return (String)data.get(key); }
  public Set<String> keySet() { return data.keySet(); }
}
""",
    "android/os/Environment.java": """
package android.os;
import java.io.File;
public final class Environment {
  public static final String DIRECTORY_DOWNLOADS = "Download";
  public static File getExternalStoragePublicDirectory(String directory) {
    return new File(System.getProperty("test.downloads"));
  }
}
""",
    "android/util/Log.java": """
package android.util;
import java.util.*;
public final class Log {
  public static final List<String> warnings = Collections.synchronizedList(new ArrayList<>());
  public static int i(String tag, String message) { return 0; }
  public static int w(String tag, String message) { warnings.add(message); return 0; }
}
""",
}


def jdk_tool(name):
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        suffix = ".exe" if os.name == "nt" else ""
        candidate = Path(java_home) / "bin" / (name + suffix)
        if candidate.is_file():
            return str(candidate)
    found = shutil.which(name)
    if not found:
        raise SystemExit(f"JDK 17+ required: cannot find {name}; set JAVA_HOME")
    return found


def main():
    namespace = "{http://schemas.android.com/apk/res/android}"
    manifest = ET.parse(BASE.parent / "app/src/main/AndroidManifest.xml").getroot()
    permissions = {item.get(namespace + "name") for item in manifest.findall("uses-permission")}
    assert "com.sagiadinos.garlic.launcher.permission.CONTROL" in permissions, "CONTROL permission missing"
    activity = manifest.find("application/activity")
    assert activity.get(namespace + "name") == "com.sagiadinos.garlic.player.java.GarlicActivity", "activity identity changed"
    assert activity.get(namespace + "exported") == "true", "launcher cannot start the player"
    assert manifest.find("queries/provider").get(namespace + "authorities") == \
        "com.sagiadinos.garlic.launcher.SettingsProvider", "provider visibility changed"
    packages = {item.get(namespace + "name") for item in manifest.findall("queries/package")}
    assert {"com.sagiadinos.garlic.launcher", "com.tpv.app.tpvlauncher"} <= packages, "launcher discovery visibility changed"
    print("PASS: 5 player manifest permission/activity/provider/Philips visibility checks", flush=True)
    with tempfile.TemporaryDirectory(prefix="loopwall-provider-test-") as temp:
        root = Path(temp)
        stubs = []
        for relative, content in STUBS.items():
            path = root / "stubs" / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
            stubs.append(path)
        classes = root / "classes"
        classes.mkdir()
        sources = [SOURCE / (name + ".java") for name in
                   ("LauncherInterface", "LauncherProviderClient", "GarlicLauncher", "UpdateApk")]
        subprocess.run([jdk_tool("javac"), "--release", "17", "-encoding", "UTF-8",
                        "-d", str(classes), *map(str, stubs), *map(str, sources),
                        str(BASE / "LauncherProviderHarness.java")], check=True)
        subprocess.run([jdk_tool("java"), f"-Dtest.downloads={root / 'downloads'}",
                        "-cp", str(classes),
                        "com.sagiadinos.garlic.player.java.LauncherProviderHarness",
                        str(BASE.parent / "app/src/main/java")], check=True)


if __name__ == "__main__":
    main()
