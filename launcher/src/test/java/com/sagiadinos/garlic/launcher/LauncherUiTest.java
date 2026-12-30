package com.sagiadinos.garlic.launcher;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Looper;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.ScrollView;
import android.widget.TextView;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

/** Layout, remote-focus and license access regressions on the supported API baseline. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {25, 35}, qualifiers = "mdpi")
public class LauncherUiTest
{
    @Test
    public void portraitWithLargeTextKeepsActionsScrollableAndFocusable()
    {
        assertScrollableLayout("w360dp-h640dp-mdpi", 360, 640);
    }

    @Test
    public void landscapeWithLargeTextKeepsActionsScrollableAndFocusable()
    {
        assertScrollableLayout("w800dp-h360dp-mdpi", 800, 360);
    }

    @Test
    public void aboutPageShowsAttributionAndCopiesSourceWithoutLeavingKiosk()
    {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        activity.setTheme(R.style.LoopWallTheme);
        LauncherAboutDialog.show(activity);

        AlertDialog dialog = ShadowAlertDialog.getLatestAlertDialog();
        ScrollView scroll = (ScrollView) shadowOf(dialog).getView();
        TextView body = (TextView) scroll.getChildAt(0);
        String text = body.getText().toString();
        assertTrue(text.contains("Nikolaos Sagiadinos"));
        assertTrue(text.contains(BuildConfig.VERSION_NAME));
        assertTrue(text.contains("GNU Affero General Public License"));
        assertTrue(text.contains(activity.getString(R.string.source_url)));
        assertTrue(body.isTextSelectable());

        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).performClick();
        // AlertDialog dispatches button listeners through the main Handler.
        shadowOf(Looper.getMainLooper()).idle();

        ClipboardManager clipboard = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
        assertNotNull(clipboard.getPrimaryClip());
        assertEquals(activity.getString(R.string.source_url), clipboard.getPrimaryClip().getItemAt(0).getText().toString());
        assertNull(shadowOf(activity).getNextStartedActivity());
    }

    @Test
    public void licensePageContainsFullLocalLicenseAndCanScroll()
    {
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        activity.setTheme(R.style.LoopWallTheme);
        LauncherAboutDialog.show(activity);
        ShadowAlertDialog.getLatestAlertDialog().getButton(AlertDialog.BUTTON_NEGATIVE).performClick();
        shadowOf(Looper.getMainLooper()).idle();

        AlertDialog dialog = ShadowAlertDialog.getLatestAlertDialog();
        ScrollView scroll = (ScrollView) shadowOf(dialog).getView();
        TextView body = (TextView) scroll.getChildAt(0);
        assertTrue(body.getText().toString().contains("GNU AFFERO GENERAL PUBLIC LICENSE"));
        assertTrue(body.getText().toString().contains("END OF TERMS AND CONDITIONS"));
        assertTrue(body.getText().length() > 30000);
        measure(scroll, 360, 400);
        assertTrue(scroll.getChildAt(0).getMeasuredHeight() > scroll.getMeasuredHeight());
        assertNull(shadowOf(activity).getNextStartedActivity());
    }

    @SuppressWarnings("deprecation")
    private void assertScrollableLayout(String qualifiers, int width, int height)
    {
        RuntimeEnvironment.setQualifiers(qualifiers);
        Activity activity = Robolectric.buildActivity(Activity.class).setup().get();
        activity.setTheme(R.style.LoopWallTheme);
        Configuration configuration = new Configuration(activity.getResources().getConfiguration());
        configuration.fontScale = 1.5f;
        activity.getResources().updateConfiguration(configuration, activity.getResources().getDisplayMetrics());
        for (int resource : new int[] { R.layout.main, R.layout.activity_config_admin })
        {
            View root = LayoutInflater.from(activity).inflate(resource, null);
            assertTrue(root instanceof ScrollView);
            revealButtons(root);
            measure(root, width, height);
            ScrollView scroll = (ScrollView) root;
            assertTrue(scroll.getChildAt(0).getMeasuredHeight() > height);
            assertControlsWithinWidth(root);
        }
    }

    private void revealButtons(View view)
    {
        if (view instanceof Button)
            view.setVisibility(View.VISIBLE);
        if (view instanceof ViewGroup)
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++)
                revealButtons(((ViewGroup) view).getChildAt(i));
    }

    private void assertControlsWithinWidth(View view)
    {
        if (view instanceof Button && view.getVisibility() == View.VISIBLE)
        {
            assertTrue("button must remain reachable by keyboard/remote", view.isFocusable());
            assertTrue("button must have a readable touch target", view.getMeasuredHeight() >= 56);
        }
        if (view instanceof ViewGroup)
        {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++)
            {
                View child = group.getChildAt(i);
                if (child.getVisibility() == View.GONE)
                    continue;
                assertTrue("control extends past left edge", child.getLeft() >= 0);
                assertTrue("control extends past right edge", child.getRight() <= group.getMeasuredWidth());
                assertControlsWithinWidth(child);
            }
        }
    }

    private void measure(View root, int width, int height)
    {
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, width, height);
    }
}
