package com.proveit.app.features.camera.data

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

@Module
@InstallIn(SingletonComponent::class)
abstract class DraftCaptureBindings {
    @Binds
    abstract fun bindDraftCaptureManager(
        draftCaptureStore: DraftCaptureStore
    ): DraftCaptureManager
}
