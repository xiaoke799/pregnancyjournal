package com.xiaoke799.pregnancyjournal

import android.app.Application
import com.xiaoke799.pregnancyjournal.data.AppContainer

class PjApp : Application() {

    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }
}