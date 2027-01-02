package com.sagiadinos.garlic.launcher.receiver;

import android.content.Context;
import android.content.Intent;
import android.os.StatFs;
import com.sagiadinos.garlic.launcher.configuration.MainConfiguration;
import com.sagiadinos.garlic.launcher.helper.CopyHandler;
import com.sagiadinos.garlic.launcher.helper.UsbProgramStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockedConstruction;
import java.nio.charset.StandardCharsets;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class UsbConnectionReceiverSmilTest {
    @TempDir Path tmp;
    Path source, live;
    Context context;
    MainConfiguration settings;
    UsbConnectionReceiver receiver;
    Intent change;

    private static void write(Path path, String text) throws IOException {
        Files.write(path, text.getBytes(StandardCharsets.UTF_8));
    }

    private static String read(Path path) throws IOException {
        return new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
    }

    @BeforeEach void setUp() throws IOException {
        source = Files.createDirectories(tmp.resolve("stick/SMIL"));
        live = Files.createDirectories(tmp.resolve("files/SMIL"));
        write(live.resolve("index.smil"), "<smil><!--old--></smil>");
        write(source.resolve("index.smil"), "<smil><!--new--></smil>");
        write(source.resolveSibling("config.xml"), "<configuration/>");
        context = mock(Context.class);
        settings = mock(MainConfiguration.class);
        change = mock(Intent.class);
        when(context.getExternalFilesDir("/SMIL")).thenReturn(live.toFile());
        receiver = spy(new UsbConnectionReceiver());
        doReturn(settings).when(receiver).createMainConfiguration();
        doReturn(change).when(receiver).createIntent("com.sagiadinos.garlic.player.java.SmilIndexReceiver");
    }

    private MockedConstruction<StatFs> space(long blocks) {
        return mockConstruction(StatFs.class, (stat, ignored) -> {
            when(stat.getBlockSizeLong()).thenReturn(1024L);
            when(stat.getAvailableBlocksLong()).thenReturn(blocks);
        });
    }

    private void mount() { receiver.importMount(context, source.getParent().toString()); }

    @Test void validatedProgramWinsAndLastGenerationSurvives() throws IOException {
        try (var disk = space(4096)) { mount(); }
        String index = live.resolve("index.smil").toFile().getAbsolutePath();
        verify(settings).storeSmilIndex(index);
        verify(change).putExtra("smil_index_path", index);
        verify(context).sendBroadcast(change);
        verify(receiver, never()).createIntent("com.sagiadinos.garlic.launcher.receiver.ConfigXMLReceiver");
        assertTrue(read(live.resolve("index.smil")).contains("new"));
        assertTrue(read(live.resolveSibling(".loopwall-usb-previous/index.smil")).contains("old"));
    }

    private void unchangedOnFailure() throws IOException {
        assertThrows(IOException.class, this::mount);
        verify(settings, never()).storeSmilIndex(any());
        verify(context, never()).sendBroadcast(any());
        assertTrue(read(live.resolve("index.smil")).contains("old"));
    }

    @Test void outOfSpaceNeverRemovesPreviousProgramOrFallsThrough() throws IOException {
        try (var disk = space(0)) { unchangedOnFailure(); }
    }

    @Test void missingEntryNeverSwitches() throws IOException {
        Files.delete(source.resolve("index.smil"));
        unchangedOnFailure();
    }

    @Test void brokenEntryNeverSwitches() throws IOException {
        write(source.resolve("index.smil"), "<smil><body>");
        unchangedOnFailure();
    }

    @Test void missingLocalMediaNeverSwitches() throws IOException {
        write(source.resolve("index.smil"), "<smil><body><img src=\"missing.jpg\"/></body></smil>");
        unchangedOnFailure();
    }

    @Test void encodedFileNamesAndLiteralPlusAreResolvedBeforePublishing() throws IOException {
        write(source.resolve("index.smil"), "<smil><body><img src=\"a+b%20c.jpg?rev=2\"/></body></smil>");
        unchangedOnFailure();
        write(source.resolve("a+b c.jpg"), "image");
        try (var disk = space(4096)) { mount(); }
        assertEquals("image", read(live.resolve("a+b c.jpg")));
    }

    @Test void siblingFileCannotStandInForMissingLocalDependency() throws IOException {
        write(source.resolve("index.smil"), "<smil><body><ref src=\"../config.xml\"/></body></smil>");
        unchangedOnFailure();
    }

    @Test void notificationFailureRollsBackFilesAndSettings() throws IOException {
        when(settings.getSmilIndex()).thenReturn("previous");
        doThrow(new IllegalStateException()).when(context).sendBroadcast(change);
        try (var disk = space(4096)) { assertThrows(IOException.class, this::mount); }
        verify(settings).storeSmilIndex("previous");
        assertTrue(read(live.resolve("index.smil")).contains("old"));
    }

    @Test void interruptedRenameRestoresLastKnownGoodDirectory() throws IOException {
        Files.move(live, live.resolveSibling(".loopwall-usb-previous"));
        Files.createDirectories(live);
        Files.createDirectories(live.resolveSibling(".loopwall-usb-pending"));
        new UsbProgramStore(live.toFile(), new CopyHandler()).recover();
        assertTrue(read(live.resolve("index.smil")).contains("old"));
        assertFalse(Files.exists(live.resolveSibling(".loopwall-usb-pending")));
    }
}
