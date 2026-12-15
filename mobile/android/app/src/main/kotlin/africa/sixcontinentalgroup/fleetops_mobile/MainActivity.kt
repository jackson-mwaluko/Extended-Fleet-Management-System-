package africa.sixcontinentalgroup.fleetops_mobile

import android.Manifest
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.core.location.LocationCompat
import androidx.core.location.LocationManagerCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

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
