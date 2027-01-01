const auth = require('./modules/auth');
const UsersService = require('./api/users');
const ReportsService = require('./api/reports');
const Logger = require('./utils/logger');
const { ROLES } = require('./utils/constants');
const ValidationUtils = require('./utils/validation');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

if (!reducedMotion && finePointer) {
    document.querySelectorAll('[data-tilt]').forEach((card) => {
        card.addEventListener('pointermove', (event) => {
            const bounds = card.getBoundingClientRect();
            const x = (event.clientX - bounds.left) / bounds.width - 0.5;
            const y = (event.clientY - bounds.top) / bounds.height - 0.5;
            card.style.setProperty('--tilt-x', `${(-y * 5).toFixed(2)}deg`);
            card.style.setProperty('--tilt-y', `${(x * 5).toFixed(2)}deg`);
        });

        card.addEventListener('pointerleave', () => {
            card.style.setProperty('--tilt-x', '0deg');
            card.style.setProperty('--tilt-y', '0deg');
        });
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    // Production Safety: Catch unhandled promise rejections globally
    window.addEventListener('unhandledrejection', (event) => {
        Logger.error('Unhandled Promise Rejection', event.reason);
        if (process.env.NODE_ENV === 'production') {
            event.preventDefault(); // Prevent cluttering the console if we've logged it
        }
    });

    // Store cleanup functions for any subscriptions to prevent memory leaks
    const activeSubscriptions = [];

    // Show a subtle loading state if the backend is waking up
    const statusEl = document.getElementById('management-status');
    if (statusEl) statusEl.textContent = 'Connecting to secure server...';

    // Initialize Auth state from session. 
    // Note: Render free tier may take ~30s to respond if cold.
    await auth.initialize();

    // Clear "Connecting" status for regular users if workspace logic isn't triggered
    if (!auth.isModerator() && statusEl && statusEl.textContent === 'Connecting to secure server...') {
        statusEl.textContent = '';
    }

    const loginForm = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');

    document.querySelectorAll('[data-password-target]').forEach((toggle) => {
        toggle.addEventListener('click', () => {
            const passwordField = document.getElementById(toggle.dataset.passwordTarget);
            if (!passwordField) return;

            const isVisible = passwordField.type === 'text';
            passwordField.type = isVisible ? 'password' : 'text';
            toggle.classList.toggle('is-visible', !isVisible);
            toggle.setAttribute('aria-pressed', String(!isVisible));
            toggle.setAttribute('aria-label', isVisible ? 'Show password' : 'Hide password');
        });
    });

    // Toggle Forms
    const loginBtn = document.getElementById('loginFormButton');
    const registerBtn = document.getElementById('registerFormButton');

    // Handle Navigation Auth UI
    const loginNavLink = document.getElementById('login-nav-link');
    const userNavItem = document.getElementById('user-nav-item');
    const adminNavLink = document.getElementById('admin-nav-link');
    const moderatorNavLink = document.getElementById('moderator-nav-link');

    const updateNavUI = () => {
        const isAuthenticated = auth.getIsAuthenticated();
        const user = auth.getCurrentUser();

        if (isAuthenticated) {
            if (loginNavLink) loginNavLink.style.display = 'none'; // Hide login link
            if (adminNavLink) adminNavLink.style.display = auth.isAdmin() ? 'inline-flex' : 'none'; // Show admin link if admin
            if (moderatorNavLink) moderatorNavLink.style.display = auth.isModerator() ? 'inline-flex' : 'none'; // Show moderator link if moderator or admin

            if (userNavItem) {
                userNavItem.style.display = 'flex';
                const btn = userNavItem.querySelector('.dropbtn');
                if (btn) {
                    const span = btn.querySelector('span') || btn;
                    span.textContent = user.firstName || 'Account';
                    btn.setAttribute('data-initial', (user.firstName || 'U').charAt(0).toUpperCase());
                }
            }
        } else {
            if (loginNavLink) loginNavLink.style.display = 'inline-flex';
            if (userNavItem) userNavItem.style.display = 'none';
            if (adminNavLink) adminNavLink.style.display = 'none';
            if (moderatorNavLink) moderatorNavLink.style.display = 'none';
        }
    };

    updateNavUI();
    activeSubscriptions.push(auth.subscribe(updateNavUI));

    const dashboardUserName = document.getElementById('user-name');
    if (dashboardUserName) {
        const dashboardUser = auth.getCurrentUser();
        dashboardUserName.textContent = dashboardUser?.firstName
            || dashboardUser?.displayName
            || dashboardUser?.email
            || 'Guest';
    }

    // Profile Dropdown Toggle Logic
    const profileBtn = document.querySelector('.dropbtn');
    const dropdownContent = document.querySelector('.dropdown-content');

    if (profileBtn && dropdownContent) {
        profileBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isShowing = dropdownContent.classList.toggle('show');
            // Accessibility: Focus first link if opened
            if (isShowing) dropdownContent.querySelector('a')?.focus();
        });

        // Close dropdown when clicking outside
        document.addEventListener('click', (e) => {
            // Only close if the click is outside BOTH the button and the sidebar itself
            if (!profileBtn.contains(e.target) && !dropdownContent.contains(e.target)) {
                dropdownContent.classList.remove('show');
            }
        });
    }

    if (loginBtn && registerBtn && loginForm && registerForm) {
        loginBtn.addEventListener('click', () => {
            loginForm.style.display = 'block';
            registerForm.style.display = 'none';
            loginBtn.classList.add('active-toggle');
            registerBtn.classList.remove('active-toggle');
        });
        registerBtn.addEventListener('click', () => {
            loginForm.style.display = 'none';
            registerForm.style.display = 'block';
            registerBtn.classList.add('active-toggle');
            loginBtn.classList.remove('active-toggle');
        });
    }

    // Logout Logic
    const performLogout = (e) => {
        e.preventDefault();
        auth.logout();
        // Using root-relative path for Vercel cleanUrls compatibility
        window.location.href = '/login';
    };

    const logoutLinks = ['logout-link', 'logout-link-sidebar'];
    logoutLinks.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', performLogout);
    });

    // Handle Login
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = loginForm.querySelector('button[type="submit"]');
            const originalText = submitBtn.textContent;
            setLoading(submitBtn, true);

            const formData = new FormData(loginForm);
            const data = Object.fromEntries(formData.entries());

            try {
                const result = await auth.login(data.email, data.password);
                if (result.success) {
                    window.location.href = result.role === 'admin'
                        ? '/admin'
                        : result.role === 'moderator'
                            ? '/moderator'
                            : '/dashboard';
                }
            } catch (error) {
                Logger.error('Login failed', error, { email: data.email });
                if (error.status === 403) {
                    showAuthError('Security Lock: Account is temporarily locked.');
                } else if (error.status === 401) {
                    showAuthError('Invalid email or password.');
                } else {
                    showAuthError(error.message || 'An unexpected error occurred during login.');
                }
            } finally {
                setLoading(submitBtn, false, originalText);
            }
        });
    }

    // Handle Registration
    if (registerForm) {
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = registerForm.querySelector('button[type="submit"]');
            const originalText = submitBtn.textContent;
            setLoading(submitBtn, true);

            const formData = new FormData(registerForm);
            const data = Object.fromEntries(formData.entries());

            try {
                if (data.SetPassword !== data.confirmPassword) {
                    throw new Error('Passwords do not match');
                }

                const result = await auth.register(
                    data.firstName, 
                    data.lastName || '', 
                    data.email, 
                    data.SetPassword
                );
                if (result.success) {
                    loginForm.querySelector('[name="email"]').value = data.email;
                    showAuthError('Registration successful! Please login.');
                    loginBtn.click();
                }
            } catch (error) {
                Logger.error('Registration failed', error, { email: data.email });
            } finally {
                setLoading(submitBtn, false, originalText);
            }
        });
    }

    // Handle Dynamic Sidebar Content
    if (dropdownContent && auth.getIsAuthenticated()) {
        const user = auth.getCurrentUser();
        
        // Remove the redundant 'My Profile' link as it's now handled in the header
        const profileLink = dropdownContent.querySelector('a[href="/#auth-profile-section"]');
        if (profileLink) profileLink.remove();

        // Create Sidebar Header if it doesn't exist
        let sidebarHeader = dropdownContent.querySelector('.sidebar-header');
        if (!sidebarHeader) {
            sidebarHeader = document.createElement('div');
            sidebarHeader.className = 'sidebar-header';
            dropdownContent.prepend(sidebarHeader);
        }

        sidebarHeader.innerHTML = `
            <h3>${ValidationUtils.sanitizeHtml(user.firstName)} ${ValidationUtils.sanitizeHtml(user.lastName || '')}</h3>
            <p style="word-break: break-all;">${user.email}</p>
            <span class="role-badge">${user.role || 'user'}</span>
        `;

        // Hide the old on-page profile section
        const userProfileSection = document.getElementById('auth-profile-section');
        if (userProfileSection) userProfileSection.style.display = 'none';
    }

    // Handle User Table Rendering for Admin/Moderator Workspaces
    const usersBody = document.getElementById('users-body');
    const reportsList = document.getElementById('reports-list');
    const reportForm = document.getElementById('reportForm');

    const generateReportContentId = () => {
        const now = new Date();
        const date = now.toISOString().slice(0, 10).replace(/-/g, '');
        const time = now.toISOString().slice(11, 23).replace(/[:.]/g, '');
        const currentUser = auth.getCurrentUser();
        const rawUserId = currentUser?.id || currentUser?._id || 'unknown';
        const safeUserId = String(rawUserId)
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(-24) || 'unknown';
        return `RPT-${date}-${time}-${safeUserId}`;
    };

    const refreshReportContentId = () => {
        const generatedContentId = generateReportContentId();
        const contentIdDisplay = reportForm?.querySelector('input[name="contentIdDisplay"]');
        const contentIdField = reportForm?.querySelector('input[name="contentId"]');
        if (contentIdDisplay) contentIdDisplay.value = generatedContentId;
        if (contentIdField) contentIdField.value = generatedContentId;
    };

    const loadProfile = async () => {
        const profileGrid = document.getElementById('profile-grid');
        if (!profileGrid) return;
        try {
            const user = auth.getCurrentUser();
            if (!user) return;
            profileGrid.innerHTML = `
                <div class="profile-item"><strong>First Name:</strong> <span>${ValidationUtils.sanitizeHtml(user.firstName)}</span></div>
                <div class="profile-item"><strong>Last Name:</strong> <span>${ValidationUtils.sanitizeHtml(user.lastName || '')}</span></div>
                <div class="profile-item"><strong>Email:</strong> <span>${ValidationUtils.sanitizeHtml(user.email)}</span></div>
                <div class="profile-item"><strong>Role:</strong> <span class="role-badge">${user.role}</span></div>
            `;
        } catch (error) {
            Logger.error('Profile display failed', error);
            profileGrid.innerHTML = '<p class="auth-message error">Failed to display profile info.</p>';
        }
    };

    const loadUsers = async () => {
        if (!usersBody) return;
        // Inject Skeletons
        usersBody.innerHTML = Array(5).fill(0).map(() => `
            <tr>
                <td><div class="skeleton skeleton-text" style="width: 80%"></div></td>
                <td><div class="skeleton skeleton-text" style="width: 60%"></div></td>
                <td><div class="skeleton skeleton-pill"></div></td>
                <td><div class="skeleton skeleton-pill"></div></td>
                <td><div style="display: flex; gap: 0.5rem;"><div class="skeleton skeleton-btn"></div><div class="skeleton skeleton-btn"></div></div></td>
            </tr>
        `).join('');

        try {
            const response = await UsersService.getAllUsers(); // Returns { users: [...] }
            const users = response.users || [];

            usersBody.innerHTML = users.length ? users.map((user, index) => {
                const isLocked = user.lockUntil && new Date(user.lockUntil) > new Date();
                const userId = user.id || user._id;
                const fName = ValidationUtils.sanitizeHtml(user.firstName || '');
                const lName = ValidationUtils.sanitizeHtml(user.lastName || '');
                
                return `
                    <tr class="fade-in-up" style="animation-delay: ${index * 0.05}s">
                        <td><strong>${fName || 'Unnamed'} ${lName}</strong></td>
                        <td>${ValidationUtils.sanitizeHtml(user.email)}</td>
                        <td><span class="role-badge">${user.role}</span></td>
                        <td>
                            <span class="status-pill ${isLocked ? 'locked' : 'active'}">${isLocked ? 'Locked' : 'Active'}</span>
                        </td>
                        <td>
                            <div style="display: flex; gap: 0.5rem;">
                                <button class="call-btn action-btn" style="padding: 5px 10px; font-size: 0.7rem; margin: 0;" data-id="${userId}" data-action="lock">Lock</button>
                                ${auth.isAdmin() && user.role !== ROLES.ADMIN ? `
                                    <button class="call-btn action-btn" style="padding: 5px 10px; font-size: 0.7rem; margin: 0;" data-id="${userId}" data-action="promote">Promote</button>
                                    <button class="call-btn action-btn" style="padding: 5px 10px; font-size: 0.7rem; margin: 0; background: var(--error-text);" data-id="${userId}" data-action="delete">Delete</button>
                                ` : ''}
                            </div>
                        </td>
                    </tr>`;
            }).join('') : '<tr><td colspan="5" style="text-align: center; padding: 2rem;">No users found in the system.</td></tr>';
        } catch (error) {
            Logger.error('Failed to load users', error);
            if (error.status === 401 || error.status === 403) {
                usersBody.innerHTML = `<tr><td colspan="5" class="auth-message error">Access Denied: You do not have permission to view users.</td></tr>`;
            } else {
                usersBody.innerHTML = `<tr><td colspan="5">
                    <div class="auth-message error">Connection Error: ${error.message || 'An unexpected error occurred'} (Server may be waking up)</div>
                    <button class="call-btn" onclick="location.reload()" style="padding: 5px 15px; font-size: 0.8rem;">Retry Connection</button>
                </td></tr>`;
            }
        }
    };

    const loadReports = async () => {
        if (!reportsList) return;
        // Inject Skeletons
        reportsList.innerHTML = Array(3).fill(0).map(() => `
            <div class="info-card" style="margin-bottom: 1rem; border-left: 4px solid #eee;">
                <div style="display: flex; justify-content: space-between; margin-bottom: 0.75rem;">
                    <div class="skeleton skeleton-title" style="width: 40%"></div>
                    <div class="skeleton skeleton-pill"></div>
                </div>
                <div class="skeleton skeleton-text" style="width: 90%"></div>
                <div class="skeleton skeleton-text" style="width: 70%"></div>
            </div>
        `).join('');

        try {
            const role = auth.getUserRole();
            const response = await ReportsService.getReports(role);
            const reports = response.reports || [];
            reportsList.innerHTML = reports.length ? reports.map((report, index) => `
                <div class="info-card fade-in-up" style="margin-bottom: 1rem; border-left: 4px solid var(--accent); animation-delay: ${index * 0.05}s">
                    <div style="display: flex; justify-content: space-between;">
                        <strong>${report.reportType}</strong>
                        <span class="service-tag">${report.priority}</span>
                    </div>
                    <p style="margin: 0.5rem 0;">${report.description}</p>
                    <small><strong>Target:</strong> ${report.contentType} (${report.contentId}) | <strong>Status:</strong> ${report.status || 'open'}</small>
                </div>
            `).join('') : '<div class="info-card"><p>No active reports to display.</p></div>';
        } catch (error) {
            Logger.error('Failed to load reports', error);
            if (error.status === 403) {
                reportsList.innerHTML = `<div class="auth-message error">You are not authorized to view reports.</div>`;
            } else {
                reportsList.innerHTML = `
                    <div class="auth-message error">Network Error: Could not fetch reports.</div>
                    <button class="call-btn" onclick="location.reload()" style="padding: 5px 15px; font-size: 0.8rem; margin: 10px 0;">
                        Retry Connection
                    </button>`;
            }
        }
    };

    // Handle Action Clicks (Delegation)
    if (usersBody) {
        usersBody.addEventListener('click', async (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;

            const { id, action } = btn.dataset;
            const originalText = btn.textContent;
            
            try {
                setLoading(btn, true);
                if (action === 'lock') {
                    let duration = null;
                    if (auth.isAdmin()) { // Only admin can specify duration
                        // TODO: Replace with a custom modal for better UX and validation
                        // For now, a simple prompt:
                        const input = window.prompt('Enter lock duration in minutes (e.g., 1440 for 1 day). Leave blank for default (1 day for moderator, indefinite for admin):');
                        if (input === null) { // User cancelled
                            setLoading(btn, false, originalText);
                            return;
                        }
                        const parsedDuration = parseInt(input.trim(), 10);
                        if (input.trim() !== '' && (isNaN(parsedDuration) || parsedDuration <= 0)) {
                            return showToast('Invalid duration. Please enter a positive number or leave blank.', 'error');
                        }
                        duration = input.trim() === '' ? null : parsedDuration;
                    }
                    await UsersService.lockUser(id, duration);
                } else if (action === 'promote') {
                    if (confirm('Promote this user to Admin?')) await UsersService.promoteToAdmin(id);
                } else if (action === 'delete') {
                    if (confirm('Permanently delete this user?')) await UsersService.deleteUser(id);
                }
                await loadUsers();
            } catch (error) {
                Logger.error(`User action (${action}) failed for ID: ${id}`, error);
            } finally {
                setLoading(btn, false, originalText);
            }
        });
    }

    // Handle Report Creation
    if (reportForm) {
        const descField = reportForm.querySelector('textarea[name="description"]');
        const counterDisplay = reportForm.querySelector('.char-counter span');
        
        if (descField && counterDisplay) {
            descField.addEventListener('input', () => {
                counterDisplay.textContent = descField.value.length;
            });
        }

        refreshReportContentId();

        reportForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            refreshReportContentId();
            const formData = new FormData(reportForm);
            const submitBtn = reportForm.querySelector('button');
            
            const reportData = {
                contentId: formData.get('contentId').trim(),
                contentType: formData.get('contentType'),
                reportType: formData.get('reportType'),
                description: formData.get('description').trim(),
                priority: formData.get('priority')
            };

            // Client-side Integrity Check
            if (!reportData.contentId || !reportData.contentType || !reportData.reportType) {
                return showToast('Please fill out all required report fields.', 'error');
            }

            try {
                setLoading(submitBtn, true);
                await ReportsService.createReport(reportData);
                reportForm.reset();
                refreshReportContentId();
                await loadReports();
                showToast('Report created successfully!', 'success');
            } catch (error) { // Error already logged in ReportsService
                showToast(error.message || 'Failed to create report', 'error');
            } finally {
                setLoading(submitBtn, false, 'Create Report');
            }
        });
    }

    // Initialize Management Workspaces
    if (auth.isModerator() && (usersBody || reportsList)) {
        if (statusEl) statusEl.textContent = 'Initializing workspace...';
        Promise.all([loadUsers(), loadReports(), loadProfile()]).then(() => {
            if (statusEl) statusEl.textContent = 'Workspace ready.';
        });
    }

    // If your app ever implements page transitions or "unmounting"
    window.addEventListener('unload', () => {
        activeSubscriptions.forEach(unsubscribe => unsubscribe());
        activeSubscriptions.length = 0;
    });
});

function showToast(message, type = 'success') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icon = type === 'success' ? '✓' : (type === 'error' ? '!' : 'i');
    
    toast.innerHTML = `
        <div class="toast-icon">${icon}</div>
        <div class="toast-content">${ValidationUtils.sanitizeHtml(message)}</div>
        <button class="toast-close" aria-label="Close notification">&times;</button>
    `;

    container.appendChild(toast);

    const dismiss = () => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    };

    // Auto-dismiss
    const autoDismissTimeout = setTimeout(dismiss, 4000);

    // Manual dismiss
    toast.querySelector('.toast-close').addEventListener('click', () => {
        clearTimeout(autoDismissTimeout);
        dismiss();
    });
}

function setLoading(button, isLoading, originalText) {
    button.disabled = isLoading;
    button.textContent = isLoading ? 'Processing...' : originalText;
    button.style.opacity = isLoading ? '0.7' : '1';
}

function showAuthError(msg) {
    const authMessage = document.getElementById('authMessage');
    if (authMessage) {
        authMessage.className = 'auth-message error';
        authMessage.textContent = msg;
        authMessage.style.display = 'block';
    }
}