/* SPDX-License-Identifier: AGPL-3.0-only */
package com.sagiadinos.garlic.player.java;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.sun.source.util.JavacTask;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaFileObject;
import javax.tools.ToolProvider;

/** Executes the real GarlicLauncher/LauncherProviderClient with recording Android call stubs. */
public final class LauncherProviderHarness
{
    private static int checks;
    private static final String AUTHORITY = "content://com.sagiadinos.garlic.launcher.SettingsProvider";
    private static final String CONTROL = "com.sagiadinos.garlic.launcher.permission.CONTROL";

    static void check(boolean condition, String message)
    {
        checks++;
        if (!condition)
            throw new AssertionError(message);
    }

    static void equal(Object expected, Object actual, String message)
    {
        check(java.util.Objects.equals(expected, actual), message + "; expected=" + expected + ", actual=" + actual);
    }

    private static final class Queue implements Executor
    {
        private final ArrayDeque<Runnable> work = new ArrayDeque<>();
        public void execute(Runnable runnable) { work.add(runnable); }
        void drain() { while (!work.isEmpty()) work.remove().run(); }
    }

    private static final class Call
    {
        final String uri, method, argument;
        final Map<String, String> extras;
        Call(Uri uri, String method, String argument, Bundle bundle)
        {
            this.uri = uri.toString(); this.method = method; this.argument = argument;
            extras = bundle == null ? null : new HashMap<>();
            if (bundle != null)
                for (String key : bundle.keySet())
                    extras.put(key, bundle.getString(key));
        }
    }

    private static final class Resolver extends ContentResolver
    {
        final List<Call> calls = new ArrayList<>();
        RuntimeException failure;
        Bundle answer = answer("accepted");
        public Bundle call(Uri uri, String method, String argument, Bundle extras)
        {
            calls.add(new Call(uri, method, argument, extras));
            if (failure != null) throw failure;
            return answer;
        }
    }

    private static final class Fixture
    {
        final Queue queue = new Queue();
        final Context context = new Context();
        final Resolver resolver = new Resolver();
        final List<String> warnings = new ArrayList<>();
        final GarlicLauncher launcher;
        Fixture()
        {
            context.resolver = resolver;
            launcher = new GarlicLauncher(context, queue, warnings::add);
            queue.drain(); // only downloaded-update cleanup
        }
    }

    private static Bundle answer(String value)
    {
        Bundle result = new Bundle(); result.putString("result", value); return result;
    }

    private static void commandAndLifecycleContract()
    {
        Fixture f = new Fixture();
        f.launcher.setScreenOff();
        f.launcher.setScreenOn();
        f.launcher.activateDeepStandBy("3600");
        f.launcher.rebootOS("任务-42");
        f.launcher.closedCorrectly();
        equal(0, f.resolver.calls.size(), "submitting all operations never calls a provider inline");
        equal(0, f.context.broadcasts.size(), "submitting never sends a broadcast");
        f.queue.drain();
        equal(5, f.resolver.calls.size(), "one provider call per operation");
        String[] names = {"screen_off", "screen_on", "deep_standby", "reboot", "closed"};
        for (int i = 0; i < names.length; i++)
        {
            Call call = f.resolver.calls.get(i);
            equal(AUTHORITY, call.uri, "exact existing authority");
            equal(i < 4 ? "command" : "player_lifecycle", call.method, "exact provider method");
            equal(names[i], call.argument, "command order and spelling");
        }
        equal(null, f.resolver.calls.get(0).extras, "screen off has no extras");
        equal(null, f.resolver.calls.get(1).extras, "screen on has no extras");
        equal(Map.of("seconds_to_wakeup", "3600"), f.resolver.calls.get(2).extras, "standby string extra");
        equal(Map.of("task_id", "任务-42"), f.resolver.calls.get(3).extras, "task id preserved as string");
        equal(null, f.resolver.calls.get(4).extras, "lifecycle has no extras");
        equal(0, f.warnings.size(), "accepted operations do not warn");
        equal(0, f.context.broadcasts.size(), "successful commands and exit use no broadcasts");

        f.launcher.rebootOS(null); f.launcher.activateDeepStandBy(null); f.queue.drain();
        check(f.resolver.calls.get(5).extras.containsKey("task_id"), "null task id stays an explicit extra");
        equal(null, f.resolver.calls.get(5).extras.get("task_id"), "null task id is not serialized to text");
        equal(null, f.resolver.calls.get(6).extras.get("seconds_to_wakeup"), "null wakeup is preserved");
    }

    private static void sharedConfigurationQueue()
    {
        Fixture f = new Fixture();
        f.launcher.setScreenOff(); f.launcher.setBrightness(37); f.launcher.setScreenOn();
        equal(0, f.resolver.calls.size(), "configuration also stays off submitting thread");
        f.queue.drain();
        equal("screen_off", f.resolver.calls.get(0).argument, "command before configuration");
        equal("apply_config", f.resolver.calls.get(1).method, "existing configuration protocol preserved");
        check(f.resolver.calls.get(1).argument.contains("display.brightness\" value=\"37"), "correct configuration value");
        equal("screen_on", f.resolver.calls.get(2).argument, "command after configuration");
    }

    private static void providerFailuresNeverBroadcast()
    {
        RuntimeException[] errors = {
            new SecurityException("caller is not signed like the launcher"),
            new IllegalArgumentException("Unknown URI content://missing"),
            new IllegalArgumentException("Unsupported method command"),
            new UnsupportedOperationException("old provider"),
            new IllegalStateException("provider died")
        };
        String[] statuses = {"PERMISSION_DENIED", "UNAVAILABLE_OR_UNSUPPORTED", "UNAVAILABLE_OR_UNSUPPORTED",
                             "UNAVAILABLE_OR_UNSUPPORTED", "FAILED"};
        for (int i = 0; i < errors.length; i++)
        {
            Fixture f = new Fixture(); f.resolver.failure = errors[i];
            f.launcher.setScreenOff(); f.launcher.setScreenOn(); f.launcher.rebootOS("42");
            f.launcher.activateDeepStandBy("900"); f.launcher.closedCorrectly(); f.queue.drain();
            equal(5, f.resolver.calls.size(), "failure does not abandon subsequent queued requests");
            equal(5, f.warnings.size(), "each command and lifecycle failure is observable");
            for (String warning : f.warnings)
                check(warning.contains(statuses[i]) && warning.contains(errors[i].getClass().getSimpleName()),
                      "failure preserves reason and error class");
            equal(0, f.context.broadcasts.size(), "denied/missing/unsupported/broken provider never falls back");
            f.resolver.failure = null; f.launcher.setScreenOn(); f.queue.drain();
            equal(6, f.resolver.calls.size(), "queue remains usable after errors");
            equal(5, f.warnings.size(), "later accepted command is not misreported");
        }
    }

    private static void invalidResultsNeverBecomeSuccess()
    {
        Bundle wrongType = new Bundle(); wrongType.putInt("result", 1);
        List<Bundle> answers = Arrays.asList(null, new Bundle(), wrongType, answer(""), answer("ACCEPTED"),
                                             answer("unexpected"), answer("rejected"));
        for (int i = 0; i < answers.size(); i++)
        {
            Fixture f = new Fixture(); f.resolver.answer = answers.get(i);
            f.launcher.rebootOS("bad-response"); f.launcher.closedCorrectly(); f.queue.drain();
            equal(2, f.warnings.size(), "malformed/rejected response is reported");
            check(f.warnings.get(0).contains(i == answers.size() - 1 ? "REJECTED" : "INVALID_RESPONSE"),
                  "precise response classification");
            equal(0, f.context.broadcasts.size(), "invalid responses never select legacy receiver");
        }
    }

    private static void extrasAreSnapshotted()
    {
        Queue queue = new Queue(); List<LauncherProviderClient.Result> results = new ArrayList<>();
        List<Map<String, String>> received = new ArrayList<>();
        LauncherProviderClient client = new LauncherProviderClient(queue, (method, argument, extras) -> {
            received.add(extras);
            try { extras.put("injected", "bad"); throw new AssertionError("extras must be immutable"); }
            catch (UnsupportedOperationException expected) { checks++; }
            return "accepted";
        }, results::add);
        Map<String, String> source = new HashMap<>(); source.put("task_id", "original");
        client.command("reboot", source); source.put("task_id", "changed"); source.clear();
        equal(0, received.size(), "transport waits for executor"); queue.drain();
        equal(Map.of("task_id", "original"), received.get(0), "call owns a snapshot at submission");
        equal(LauncherProviderClient.Status.ACCEPTED, results.get(0).status, "accepted status visible to observer");
    }

    private static void workerDoesNotBlockCaller() throws Exception
    {
        ExecutorService worker = Executors.newSingleThreadExecutor();
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1), completed = new CountDownLatch(3);
        List<String> order = new ArrayList<>(); List<Thread> threads = new ArrayList<>();
        Thread caller = Thread.currentThread();
        try
        {
            LauncherProviderClient client = new LauncherProviderClient(worker, (method, argument, extras) -> {
                threads.add(Thread.currentThread()); order.add(argument);
                if (argument.equals("screen_off"))
                {
                    entered.countDown();
                    try { if (!release.await(5, TimeUnit.SECONDS)) throw new AssertionError("release timeout"); }
                    catch (InterruptedException error) { throw new AssertionError(error); }
                }
                return "accepted";
            }, result -> completed.countDown());
            client.command("screen_off", null);
            check(entered.await(5, TimeUnit.SECONDS), "provider entered worker");
            // These return while the first transport call is deliberately blocked.
            client.command("screen_on", null); client.playerClosed();
            equal(3L, completed.getCount(), "submitting thread returned before blocked provider completed");
            release.countDown();
            check(completed.await(5, TimeUnit.SECONDS), "all queued operations completed");
            equal(List.of("screen_off", "screen_on", "closed"), order, "single worker preserves submission order");
            check(threads.stream().allMatch(thread -> thread != caller), "no provider call runs on caller/UI thread");
            check(threads.stream().distinct().count() == 1, "all calls share one worker");
        }
        finally
        {
            release.countDown(); worker.shutdownNow();
            check(worker.awaitTermination(5, TimeUnit.SECONDS), "worker stopped");
        }
    }

    private static void queueRejectionIsObservable()
    {
        List<LauncherProviderClient.Result> results = new ArrayList<>();
        LauncherProviderClient client = new LauncherProviderClient(runnable -> {
            throw new RejectedExecutionException("stopped");
        }, (method, argument, extras) -> { throw new AssertionError("rejected queue must not call provider"); }, results::add);
        client.command("reboot", null); client.playerClosed();
        equal(2, results.size(), "queue rejection reported for command and exit");
        for (LauncherProviderClient.Result result : results)
        {
            equal(LauncherProviderClient.Status.QUEUE_REJECTED, result.status, "queue rejection classification");
            check(result.error instanceof RejectedExecutionException, "original queue failure retained");
        }
    }

    private static void installIsSeparateProtectedChannel() throws Exception
    {
        Fixture f = new Fixture();
        Path source = Files.createTempFile(Path.of(System.getProperty("test.downloads")).getParent(), "update-", ".apk");
        byte[] payload = {0, 1, 2, 3, 4}; Files.write(source, payload);
        f.launcher.installSoftware(source.toString());
        equal(0, f.context.broadcasts.size(), "installation copy/broadcast is queued");
        f.queue.drain();
        equal(0, f.resolver.calls.size(), "installation retains its distinct protocol");
        equal(1, f.context.broadcasts.size(), "one installation request");
        Intent request = f.context.broadcasts.get(0);
        equal("com.sagiadinos.garlic.launcher.receiver.InstallAppReceiver", request.action, "existing install action");
        equal(GarlicLauncher.PACKAGE_NAME, request.packageName, "installation target scoped to launcher");
        equal(CONTROL, f.context.permissions.get(0), "receiver must hold CONTROL signature permission");
        Path shared = Path.of(request.extras.get("apk_path"));
        check(Files.exists(shared), "launcher gets readable shared copy");
        check(Arrays.equals(payload, Files.readAllBytes(shared)), "shared APK bytes preserved");
        check(!Files.exists(source), "existing update-copy cleanup semantics preserved");
    }

    private static void allProductionJavaParses(Path sources) throws Exception
    {
        List<Path> files;
        try (var paths = Files.walk(sources))
        {
            files = paths.filter(path -> path.toString().endsWith(".java")).sorted().toList();
        }
        var compiler = ToolProvider.getSystemJavaCompiler();
        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        try (var manager = compiler.getStandardFileManager(diagnostics, Locale.ROOT, StandardCharsets.UTF_8))
        {
            var task = (JavacTask) compiler.getTask(null, manager, diagnostics,
                    List.of("-proc:none", "--release", "17"), null, manager.getJavaFileObjectsFromPaths(files));
            for (var ignored : task.parse()) { }
        }
        for (var diagnostic : diagnostics.getDiagnostics())
            if (diagnostic.getKind() == Diagnostic.Kind.ERROR)
                throw new AssertionError(diagnostic.toString());
        check(!files.isEmpty(), "production syntax sources found");
        System.out.println("PASS: syntax parse of all " + files.size() + " production Java files (including Activity callback).");
    }

    public static void main(String[] args) throws Exception
    {
        allProductionJavaParses(Path.of(args[0]));
        commandAndLifecycleContract(); sharedConfigurationQueue(); providerFailuresNeverBroadcast();
        invalidResultsNeverBecomeSuccess(); extrasAreSnapshotted(); workerDoesNotBlockCaller();
        queueRejectionIsObservable(); installIsSeparateProtectedChannel();
        System.out.println("PASS: " + checks + " checks; real GarlicLauncher and LauncherProviderClient compiled;");
        System.out.println("Provider URI/method/extras, strict responses, signature/unsupported errors, zero command/exit broadcast fallback,");
        System.out.println("ordered asynchronous execution, immutable inputs, queue rejection and protected installation protocol.");
        System.out.println("Android calls recorded with minimal stubs; real Binder signature enforcement is tested in launcher tests.");
    }
}
