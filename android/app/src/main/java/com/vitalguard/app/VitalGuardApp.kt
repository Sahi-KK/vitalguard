package com.vitalguard.app

import android.app.Application
import com.vitalguard.app.data.AppPreferences
import com.vitalguard.app.data.LocalVaultRepository
import com.vitalguard.app.notifications.VitalGuardNotifications
import com.vitalguard.app.security.AppLockManager

/**
 * Application root wiring offline-first encrypted vault, Keystore lock manager, and
 * notification channels with zero analytics or Firebase SDK initialization.
 */
class VitalGuardApp : Application() {
    lateinit var prefs: AppPreferences
        private set
    lateinit var lockManager: AppLockManager
        private set
    lateinit var vault: LocalVaultRepository
        private set

    override fun onCreate() {
        super.onCreate()
        prefs = AppPreferences(this)
        lockManager = AppLockManager(this)
        vault = LocalVaultRepository(this, lockManager, prefs)
        VitalGuardNotifications.ensureChannels(this)
    }
}
