package africa.sixcontinentalgroup.fleetops_mobile

import androidx.core.content.FileProvider

/**
 * Hands the downloaded app update to Android's installer. Its own class, so it
 * cannot clash with a plugin's FileProvider in the merged manifest.
 */
class UpdateFileProvider : FileProvider()
