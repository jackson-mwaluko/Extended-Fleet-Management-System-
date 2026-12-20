package africa.sixcontinentalgroup.fleetops_mobile

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.location.LocationCompat
import androidx.core.location.LocationManagerCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "fleetops/attendance_location")
            .setMethodCallHandler { call, result ->
                if (call.method == "currentGpsPosition") {
                    val network = call.argument<String>("provider") == "network"
                    currentGpsPosition(
                        result,
                        if (network) LocationManager.NETWORK_PROVIDER else LocationManager.GPS_PROVIDER,
                        if (network) 10_000L else 20_000L,
                    )
                }
                else result.notImplemented()
            }
        // App updates downloaded by core/app_update.dart.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "fleetops/app_update")
            .setMethodCallHandler { call, result ->
                val path = call.argument<String>("path")
                if (call.method == "install" && path != null) result.success(installUpdate(File(path)))
                else result.notImplemented()
            }
    }

    /** Opens Android's installer on [apk]; first sends the person to allow installs from FleetOps if needed. */
    private fun installUpdate(apk: File): String {
        if (!apk.isFile) return "missing"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            return "needs_permission"
        }
        val uri = FileProvider.getUriForFile(this, "$packageName.updates", apk)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            startActivity(intent)
            "started"
        } catch (_: ActivityNotFoundException) {
            "no_installer"
        }
    }

    private fun currentGpsPosition(result: MethodChannel.Result, provider: String, timeoutMillis: Long) {
        val manager = getSystemService(LocationManager::class.java)
        if (manager == null || !manager.isProviderEnabled(provider) ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) {
            result.success(null)
            return
        }

        val handler = Handler(Looper.getMainLooper())
        val cancellation = CancellationSignal()
        var completed = false
        val timeout = Runnable {
            completed = true
            cancellation.cancel()
            result.success(null)
        }
        handler.postDelayed(timeout, timeoutMillis)
        try {
            LocationManagerCompat.getCurrentLocation(manager, provider, cancellation, ContextCompat.getMainExecutor(this)) { location ->
                if (!completed) {
                    completed = true
                    handler.removeCallbacks(timeout)
                    result.success(location?.let {
                        mapOf(
                            "latitude" to it.latitude,
                            "longitude" to it.longitude,
                            "accuracy" to it.accuracy.toDouble(),
                            // Age from the monotonic clock, so a wrong phone date/time cannot make a fresh fix look stale.
                            "timestamp" to System.currentTimeMillis() -
                                (SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos) / 1_000_000L,
                            "is_mocked" to LocationCompat.isMock(it),
                        )
                    })
                }
            }
        } catch (_: SecurityException) {
            handler.removeCallbacks(timeout)
            result.success(null)
        } catch (_: IllegalArgumentException) {
            handler.removeCallbacks(timeout)
            result.success(null)
        }
    }
}
