package minecraftsession;

import java.io.File;
import java.io.FileWriter;
import java.lang.instrument.Instrumentation;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * Unattended client sessions cannot click Minecraft confirmation screens.
 * Custom datapack worlds are experimental, so quick-play stops on
 * BackupConfirmScreen until Skip and Join is chosen. This agent confirms
 * those screens on the client thread so world-ready can complete.
 *
 * Spec 04 also uses this agent for explicit spectator and PNG capture.
 * Spectator is never entered unless the package writes a spectator command.
 */
public class ClientAutoJoinAgent {
  private static volatile String logPath;
  private static volatile String lastScreen = "";
  private static volatile String lastCommandId = "";
  private static volatile boolean captureInFlight = false;

  public static void premain(String args, Instrumentation inst) {
    logPath = args;
    log("agent-start");
    Thread thread = new Thread(ClientAutoJoinAgent::loop, "minecraft-session-auto-join");
    thread.setDaemon(true);
    thread.start();
  }

  static void loop() {
    while (true) {
      try {
        tick();
      } catch (Throwable error) {
        log("tick-error " + error);
      }
      try {
        Thread.sleep(200);
      } catch (InterruptedException interrupted) {
        return;
      }
    }
  }

  static void tick() throws Exception {
    ClassLoader loader = minecraftLoader();
    if (loader == null) {
      logOnce("no-minecraft-loader");
      writeStatus("loader=missing\n");
      return;
    }
    Class<?> mcClass = Class.forName("net.minecraft.client.Minecraft", true, loader);
    Object minecraft = mcClass.getMethod("getInstance").invoke(null);
    if (minecraft == null) return;
    Method execute = mcClass.getMethod("execute", Runnable.class);
    execute.invoke(minecraft, (Runnable) () -> {
      try {
        dismissBlockingScreens(minecraft);
        writeLiveStatus(minecraft);
        processCommand(minecraft, loader);
      } catch (Throwable error) {
        log("tick-client-error " + error);
      }
    });
  }

  static ClassLoader minecraftLoader() {
    ClassLoader context = Thread.currentThread().getContextClassLoader();
    if (canLoadMinecraft(context)) return context;
    ClassLoader system = ClassLoader.getSystemClassLoader();
    if (canLoadMinecraft(system)) return system;
    for (Thread thread : Thread.getAllStackTraces().keySet()) {
      ClassLoader loader = thread.getContextClassLoader();
      if (canLoadMinecraft(loader)) return loader;
    }
    return null;
  }

  static boolean canLoadMinecraft(ClassLoader loader) {
    if (loader == null) return false;
    try {
      Class.forName("net.minecraft.client.Minecraft", false, loader);
      return true;
    } catch (ClassNotFoundException missing) {
      return false;
    }
  }

  static void dismissBlockingScreens(Object minecraft) throws Exception {
    Object gui = minecraft.getClass().getField("gui").get(minecraft);
    Object screen = gui.getClass().getMethod("screen").invoke(gui);
    String name = screen == null ? "null" : screen.getClass().getName();
    if (!name.equals(lastScreen)) {
      lastScreen = name;
      log("screen " + name);
    }
    if (screen == null) return;
    if (name.equals("net.minecraft.client.gui.screens.BackupConfirmScreen")) {
      skipBackupAndJoin(screen);
      return;
    }
    if (name.equals("net.minecraft.client.gui.screens.worldselection.ConfirmExperimentalFeaturesScreen")) {
      acceptExperimentalFeatures(screen);
    }
  }

  static void skipBackupAndJoin(Object screen) throws Exception {
    Field proceedField = screen.getClass().getDeclaredField("onProceed");
    proceedField.setAccessible(true);
    Object listener = proceedField.get(screen);
    if (listener == null) {
      log("backup-missing-listener");
      return;
    }
    Method proceed = findProceed(listener.getClass());
    proceed.invoke(listener, false, false);
    log("backup-skip-and-join");
  }

  static Method findProceed(Class<?> type) throws Exception {
    Class<?> cursor = type;
    while (cursor != null) {
      try {
        Method method = cursor.getDeclaredMethod("proceed", boolean.class, boolean.class);
        method.setAccessible(true);
        return method;
      } catch (NoSuchMethodException missing) {
        cursor = cursor.getSuperclass();
      }
    }
    for (Class<?> iface : type.getInterfaces()) {
      try {
        Method method = iface.getMethod("proceed", boolean.class, boolean.class);
        method.setAccessible(true);
        return method;
      } catch (NoSuchMethodException ignored) {
        // Keep looking through implemented interfaces.
      }
    }
    throw new NoSuchMethodException(type.getName() + ".proceed(boolean,boolean)");
  }

  static void acceptExperimentalFeatures(Object screen) throws Exception {
    Field callbackField = screen.getClass().getDeclaredField("callback");
    callbackField.setAccessible(true);
    Object callback = callbackField.get(screen);
    if (callback == null) {
      log("experimental-missing-callback");
      return;
    }
    Method accept = callback.getClass().getMethod("accept", boolean.class);
    accept.invoke(callback, true);
    log("experimental-accepted");
  }

  static void processCommand(Object minecraft, ClassLoader loader) throws Exception {
    Path commandPath = agentDir().resolve("command.txt");
    if (!Files.exists(commandPath)) return;
    String text = Files.readString(commandPath, StandardCharsets.UTF_8);
    String id = field(text, "id");
    String action = field(text, "action");
    if (id == null || action == null) return;
    if (id.equals(lastCommandId)) return;
    lastCommandId = id;
    log("command " + action + " " + id);
    if ("spectator".equals(action)) {
      enterSpectator(minecraft, loader, id);
      return;
    }
    if ("capture".equals(action)) {
      captureView(minecraft, loader, id, field(text, "path"));
      return;
    }
    if ("status".equals(action)) {
      writeResult(id, liveStatusMap(minecraft));
      return;
    }
    writeResult(id, "ok=false\nbusy=false\nerror=unknown-action\n");
  }

  static void enterSpectator(Object minecraft, ClassLoader loader, String id) {
    try {
      Object player = minecraft.getClass().getField("player").get(minecraft);
      Object level = minecraft.getClass().getField("level").get(minecraft);
      if (player == null || level == null) {
        writeResult(id, "ok=false\nbusy=true\nerror=world-not-ready\n");
        return;
      }
      Object server = minecraft.getClass().getMethod("getSingleplayerServer").invoke(minecraft);
      Class<?> gameTypeClass = Class.forName("net.minecraft.world.level.GameType", true, loader);
      Object spectator = gameTypeClass.getField("SPECTATOR").get(null);

      double[] spawn = spawnColumn(level, loader);
      int height = surfaceHeight(level, loader, (int) Math.floor(spawn[0]), (int) Math.floor(spawn[2]));
      double playerY = ((Number) player.getClass().getMethod("getY").invoke(player)).doubleValue();
      final double x = spawn[0];
      final double z = spawn[2];
      final double y = Math.max(height + 16.0, playerY + 12.0);

      Runnable finishClient = () -> {
        try {
          Object livePlayer = minecraft.getClass().getField("player").get(minecraft);
          Object gameMode = minecraft.getClass().getField("gameMode").get(minecraft);
          if (livePlayer == null) {
            writeResult(id, "ok=false\nbusy=true\nerror=world-not-ready\n");
            return;
          }
          if (gameMode != null) {
            gameMode.getClass().getMethod("setLocalMode", gameTypeClass).invoke(gameMode, spectator);
          }
          try {
            livePlayer.getClass().getMethod("snapTo", double.class, double.class, double.class)
              .invoke(livePlayer, x, y, z);
          } catch (NoSuchMethodException missingSnap) {
            livePlayer.getClass().getMethod("setPos", double.class, double.class, double.class)
              .invoke(livePlayer, x, y, z);
          }
          Object abilities = livePlayer.getClass().getMethod("getAbilities").invoke(livePlayer);
          if (abilities != null) {
            abilities.getClass().getField("mayfly").setBoolean(abilities, true);
            abilities.getClass().getField("flying").setBoolean(abilities, true);
            livePlayer.getClass().getMethod("onUpdateAbilities").invoke(livePlayer);
          }
          boolean isSpectator = Boolean.TRUE.equals(livePlayer.getClass().getMethod("isSpectator").invoke(livePlayer));
          String modeName = gameModeName(livePlayer, gameMode);
          double actualX = ((Number) livePlayer.getClass().getMethod("getX").invoke(livePlayer)).doubleValue();
          double actualY = ((Number) livePlayer.getClass().getMethod("getY").invoke(livePlayer)).doubleValue();
          double actualZ = ((Number) livePlayer.getClass().getMethod("getZ").invoke(livePlayer)).doubleValue();
          if (!isSpectator && !"spectator".equals(modeName)) {
            writeResult(id, "ok=false\nbusy=true\nerror=spectator-not-applied\n");
            return;
          }
          log("spectator-ready " + actualX + " " + actualY + " " + actualZ);
          writeResult(
            id,
            "ok=true\nbusy=false\nspectator=true\ngameMode=spectator\n"
              + "x=" + actualX + "\ny=" + actualY + "\nz=" + actualZ + "\n"
          );
        } catch (Throwable error) {
          log("spectator-client-error " + error);
          writeResult(id, "ok=false\nbusy=true\nerror=" + error + "\n");
        }
      };

      if (server == null) {
        finishClient.run();
        return;
      }
      Runnable work = () -> {
        try {
          Object playerList = server.getClass().getMethod("getPlayerList").invoke(server);
          @SuppressWarnings("unchecked")
          List<Object> players = (List<Object>) playerList.getClass().getMethod("getPlayers").invoke(playerList);
          if (players == null || players.isEmpty()) {
            throw new IllegalStateException("integrated server has no player");
          }
          Object serverPlayer = players.get(0);
          serverPlayer.getClass().getMethod("setGameMode", gameTypeClass).invoke(serverPlayer, spectator);
          serverPlayer.getClass().getMethod("teleportTo", double.class, double.class, double.class)
            .invoke(serverPlayer, x, y, z);
          minecraft.getClass().getMethod("execute", Runnable.class).invoke(minecraft, finishClient);
        } catch (Throwable error) {
          log("spectator-server-error " + error);
          writeResult(id, "ok=false\nbusy=true\nerror=" + error + "\n");
        }
      };
      try {
        server.getClass().getMethod("submit", Runnable.class).invoke(server, work);
      } catch (NoSuchMethodException missingSubmit) {
        server.getClass().getMethod("execute", Runnable.class).invoke(server, work);
      }
    } catch (Throwable error) {
      log("spectator-error " + error);
      writeResult(id, "ok=false\nbusy=true\nerror=" + error + "\n");
    }
  }

  static void captureView(Object minecraft, ClassLoader loader, String id, String outputPath) {
    try {
      if (outputPath == null || outputPath.isBlank()) {
        writeResult(id, "ok=false\nbusy=false\nerror=output-path-required\n");
        return;
      }
      if (windowBusy(minecraft)) {
        writeResult(id, "ok=false\nbusy=true\nerror=window-busy\n");
        return;
      }
      Object gameRenderer = minecraft.getClass().getField("gameRenderer").get(minecraft);
      Object renderTarget = gameRenderer.getClass().getMethod("mainRenderTarget").invoke(gameRenderer);
      if (renderTarget == null) {
        writeResult(id, "ok=false\nbusy=true\nerror=window-busy\n");
        return;
      }
      File out = new File(outputPath);
      File parent = out.getParentFile();
      if (parent != null) parent.mkdirs();
      captureInFlight = true;
      Class<?> screenshot = Class.forName("net.minecraft.client.Screenshot", true, loader);
      Class<?> renderTargetClass = Class.forName("com.mojang.blaze3d.pipeline.RenderTarget", true, loader);
      Class<?> nativeImageClass = Class.forName("com.mojang.blaze3d.platform.NativeImage", true, loader);
      Method take = screenshot.getMethod("takeScreenshot", renderTargetClass, java.util.function.Consumer.class);
      Object consumer = java.lang.reflect.Proxy.newProxyInstance(
        loader,
        new Class<?>[] { java.util.function.Consumer.class },
        (proxy, method, args) -> {
          if (!"accept".equals(method.getName()) || args == null || args.length == 0) return null;
          Object image = args[0];
          try {
            nativeImageClass.getMethod("writeToFile", File.class).invoke(image, out);
            if (out.isFile() && out.length() > 8) {
              writeResult(id, "ok=true\nbusy=false\nimagePath=" + out.getAbsolutePath() + "\n");
            } else {
              writeResult(id, "ok=false\nbusy=true\nerror=window-busy\n");
            }
          } catch (Throwable error) {
            writeResult(id, "ok=false\nbusy=true\nerror=" + error + "\n");
          } finally {
            try {
              nativeImageClass.getMethod("close").invoke(image);
            } catch (Throwable ignored) {
              // The still is already written or the capture failed.
            }
            captureInFlight = false;
          }
          return null;
        }
      );
      take.invoke(null, renderTarget, consumer);
    } catch (Throwable error) {
      captureInFlight = false;
      log("capture-error " + error);
      writeResult(id, "ok=false\nbusy=true\nerror=" + error + "\n");
    }
  }

  static boolean windowBusy(Object minecraft) throws Exception {
    if (captureInFlight) return true;
    if (Files.exists(agentDir().resolve("window-busy"))) return true;
    Object window = minecraft.getClass().getMethod("getWindow").invoke(minecraft);
    if (window == null) return true;
    int width = ((Number) window.getClass().getMethod("getWidth").invoke(window)).intValue();
    int height = ((Number) window.getClass().getMethod("getHeight").invoke(window)).intValue();
    if (width <= 0 || height <= 0) return true;
    if (Boolean.TRUE.equals(window.getClass().getMethod("isIconified").invoke(window))) return true;
    Object gui = minecraft.getClass().getField("gui").get(minecraft);
    Object overlay = gui.getClass().getMethod("overlay").invoke(gui);
    if (overlay != null) return true;
    Object player = minecraft.getClass().getField("player").get(minecraft);
    Object level = minecraft.getClass().getField("level").get(minecraft);
    return player == null || level == null;
  }

  static double[] spawnColumn(Object level, ClassLoader loader) throws Exception {
    Object respawn = level.getClass().getMethod("getRespawnData").invoke(level);
    Object pos = respawn.getClass().getMethod("pos").invoke(respawn);
    int x = ((Number) pos.getClass().getMethod("getX").invoke(pos)).intValue();
    int z = ((Number) pos.getClass().getMethod("getZ").invoke(pos)).intValue();
    return new double[] { x + 0.5, 0, z + 0.5 };
  }

  static int surfaceHeight(Object level, ClassLoader loader, int x, int z) {
    try {
      Class<?> types = Class.forName("net.minecraft.world.level.levelgen.Heightmap$Types", true, loader);
      @SuppressWarnings({ "unchecked", "rawtypes" })
      Object worldSurface = Enum.valueOf((Class<Enum>) types, "WORLD_SURFACE");
      Object height = level.getClass()
        .getMethod("getHeight", types, int.class, int.class)
        .invoke(level, worldSurface, x, z);
      return ((Number) height).intValue();
    } catch (Throwable error) {
      log("height-error " + error);
      return 80;
    }
  }

  static String gameModeName(Object player, Object gameMode) {
    try {
      if (gameMode != null) {
        Object mode = gameMode.getClass().getMethod("getPlayerMode").invoke(gameMode);
        if (mode != null) {
          Object name = mode.getClass().getMethod("getSerializedName").invoke(mode);
          if (name != null) return String.valueOf(name);
        }
      }
    } catch (Throwable ignored) {
      // Fall through to the player game mode.
    }
    try {
      Object mode = player.getClass().getMethod("gameMode").invoke(player);
      if (mode != null) {
        Object name = mode.getClass().getMethod("getSerializedName").invoke(mode);
        if (name != null) return String.valueOf(name);
      }
    } catch (Throwable ignored) {
      // Status still reports spectator from isSpectator.
    }
    return "";
  }

  static void writeLiveStatus(Object minecraft) {
    try {
      writeStatus(liveStatusMap(minecraft));
    } catch (Throwable error) {
      log("status-error " + error);
    }
  }

  static String liveStatusMap(Object minecraft) throws Exception {
    Object player = minecraft.getClass().getField("player").get(minecraft);
    Object gameMode = minecraft.getClass().getField("gameMode").get(minecraft);
    Object gui = minecraft.getClass().getField("gui").get(minecraft);
    Object screen = gui.getClass().getMethod("screen").invoke(gui);
    StringBuilder out = new StringBuilder();
    out.append("screen=").append(screen == null ? "null" : screen.getClass().getName()).append('\n');
    if (player == null) {
      out.append("player=missing\n");
      out.append("spectator=false\n");
      return out.toString();
    }
    boolean spectator = Boolean.TRUE.equals(player.getClass().getMethod("isSpectator").invoke(player));
    out.append("player=present\n");
    out.append("spectator=").append(spectator).append('\n');
    out.append("gameMode=").append(gameModeName(player, gameMode)).append('\n');
    out.append("x=").append(player.getClass().getMethod("getX").invoke(player)).append('\n');
    out.append("y=").append(player.getClass().getMethod("getY").invoke(player)).append('\n');
    out.append("z=").append(player.getClass().getMethod("getZ").invoke(player)).append('\n');
    out.append("busy=").append(windowBusy(minecraft)).append('\n');
    return out.toString();
  }

  static Path agentDir() {
    if (logPath == null || logPath.isBlank()) return Path.of(".");
    Path log = Path.of(logPath);
    Path parent = log.getParent();
    return parent == null ? Path.of(".") : parent;
  }

  static String field(String text, String key) {
    for (String line : text.split("\n")) {
      int eq = line.indexOf('=');
      if (eq <= 0) continue;
      if (line.substring(0, eq).trim().equals(key)) return line.substring(eq + 1).trim();
    }
    return null;
  }

  static void writeResult(String id, String body) {
    try {
      Path result = agentDir().resolve("result-" + id + ".txt");
      Files.writeString(result, "id=" + id + "\n" + body, StandardCharsets.UTF_8);
    } catch (Throwable error) {
      log("result-error " + error);
    }
  }

  static void writeStatus(String body) {
    try {
      Files.writeString(agentDir().resolve("status.txt"), body, StandardCharsets.UTF_8);
    } catch (Throwable ignored) {
      // Status is diagnostic; a missed write is retried on the next tick.
    }
  }

  static String lastMissing = "";

  static void logOnce(String line) {
    if (line.equals(lastMissing)) return;
    lastMissing = line;
    log(line);
  }

  static void log(String line) {
    if (logPath == null || logPath.isBlank()) return;
    try (FileWriter writer = new FileWriter(logPath, true)) {
      writer.write(System.currentTimeMillis() + " " + line + "\n");
    } catch (Throwable ignored) {
      // Logging must never block world join.
    }
  }
}
