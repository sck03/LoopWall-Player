/*
 * LoopWall Launcher information page, modified 2026-12-30.
 * Based on Garlic Launcher, Copyright (C) 2020 Nikolaos Sagiadinos.
 * This program is free software under GNU Affero General Public License version 3.
 * It is distributed without any warranty. See LICENSE.
 */
package com.sagiadinos.garlic.launcher;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/** Local information and license views do not launch a browser out of kiosk mode. */
final class LauncherAboutDialog
{
    private LauncherAboutDialog() {}

    static void show(Activity activity)
    {
        new AlertDialog.Builder(activity)
                .setTitle(R.string.about_title)
                .setView(scrollableText(activity, activity.getString(R.string.about_body, BuildConfig.VERSION_NAME)))
                .setPositiveButton(R.string.close, null)
                .setNeutralButton(R.string.copy_source_url, (dialog, which) -> {
                    ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (clipboard != null)
                    {
                        clipboard.setPrimaryClip(ClipData.newPlainText(activity.getString(R.string.copy_source_url),
                                activity.getString(R.string.source_url)));
                        Toast.makeText(activity, R.string.source_url_copied, Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton(R.string.view_license, (dialog, which) -> showLicense(activity))
                .show();
    }

    static void showLicense(Activity activity)
    {
        String license;
        try (InputStream input = activity.getResources().openRawResource(R.raw.agpl_v3);
             ByteArrayOutputStream output = new ByteArrayOutputStream())
        {
            byte[] buffer = new byte[8192];
            int length;
            while ((length = input.read(buffer)) != -1)
                output.write(buffer, 0, length);
            license = new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
        catch (IOException error)
        {
            license = activity.getString(R.string.license_unavailable);
        }
        new AlertDialog.Builder(activity)
                .setTitle(R.string.license_title)
                .setView(scrollableText(activity, license))
                .setPositiveButton(R.string.close, null)
                .show();
    }

    private static ScrollView scrollableText(Activity activity, String text)
    {
        TextView body = new TextView(activity);
        body.setText(text);
        body.setTextSize(17);
        body.setTextIsSelectable(true);
        int padding = Math.round(24 * activity.getResources().getDisplayMetrics().density);
        body.setPadding(padding, padding, padding, padding);
        ScrollView scroll = new ScrollView(activity);
        scroll.setFillViewport(true);
        scroll.addView(body);
        return scroll;
    }
}
