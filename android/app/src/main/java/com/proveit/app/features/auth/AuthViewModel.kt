package com.proveit.app.features.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.proveit.app.core.models.User
import com.proveit.app.features.auth.data.AuthRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * ViewModel for authentication state management.
 */
@HiltViewModel
class AuthViewModel @Inject constructor(
    private val authRepository: AuthRepository
) : ViewModel() {
    
    private val _authState = MutableStateFlow(AuthState())
    val authState: StateFlow<AuthState> = _authState.asStateFlow()
    
    init {
        checkAuthState()
    }
    
    private fun checkAuthState() {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true) }
            
            val result = authRepository.checkAuthState()
            
            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user
                        )
                    }
                },
                onFailure = {
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = false,
                            user = null
                        )
                    }
                }
            )
        }
    }
    
    fun login(email: String, password: String) {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true, error = null) }
            
            val result = authRepository.login(email, password)
            
            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user,
                            error = null
                        )
                    }
                },
                onFailure = { error ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Login failed"
                        )
                    }
                }
            )
        }
    }
    
    fun signUp(email: String, password: String, displayName: String?) {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true, error = null) }
            
            val result = authRepository.signUp(email, password, displayName)
            
            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user,
                            error = null
                        )
                    }
                },
                onFailure = { error ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Sign up failed"
                        )
                    }
                }
            )
        }
    }

    fun linkAnonymousAccount(email: String, password: String, displayName: String?) {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true, error = null) }

            val result = authRepository.linkAnonymousAccount(email, password, displayName)

            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user,
                            error = null
                        )
                    }
                },
                onFailure = { error ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Account upgrade failed"
                        )
                    }
                }
            )
        }
    }

    fun startFreshAccount(email: String, password: String, displayName: String?) {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true, error = null) }

            val result = authRepository.startFreshAccount(email, password, displayName)

            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user,
                            error = null
                        )
                    }
                },
                onFailure = { error ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Account creation failed"
                        )
                    }
                }
            )
        }
    }

    fun getStarted() {
        viewModelScope.launch {
            _authState.update { it.copy(isLoading = true, error = null) }

            val result = authRepository.signInAnonymously()

            result.fold(
                onSuccess = { user ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            isAuthenticated = true,
                            user = user,
                            error = null
                        )
                    }
                },
                onFailure = { error ->
                    _authState.update {
                        it.copy(
                            isLoading = false,
                            error = error.message ?: "Could not get started"
                        )
                    }
                }
            )
        }
    }
    
    fun logout() {
        viewModelScope.launch {
            authRepository.logout()
            _authState.update {
                AuthState(
                    isLoading = false,
                    isAuthenticated = false
                )
            }
        }
    }

    fun resetApp() {
        viewModelScope.launch {
            authRepository.resetApp()
            _authState.update {
                AuthState(
                    isLoading = false,
                    isAuthenticated = false
                )
            }
        }
    }
    
    fun clearError() {
        _authState.update { it.copy(error = null) }
    }
}

/**
 * Authentication state.
 */
data class AuthState(
    val isLoading: Boolean = true,
    val isAuthenticated: Boolean = false,
    val user: User? = null,
    val error: String? = null
)
