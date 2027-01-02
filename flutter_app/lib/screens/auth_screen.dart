import 'package:flutter/material.dart';
import '../api_service.dart';
import '../i18n.dart';
import '../models.dart';
import '../theme.dart';

class AuthScreen extends StatefulWidget {
  final LangController lang;
  final void Function(AuthUserModel user, SessionModel? activeSession) onAuthenticated;

  const AuthScreen({super.key, required this.lang, required this.onAuthenticated});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  String _mode = 'login'; // login | register | forgot
  int _forgotStep = 1;
  String _resetMethod = 'code'; // code | recovery
  bool _obscure = true;

  final _emailCtrl = TextEditingController();
  final _passCtrl = TextEditingController();

  final _regNameCtrl = TextEditingController();
  final _regEmailCtrl = TextEditingController();
  final _regPassCtrl = TextEditingController();
  final _regConfirmCtrl = TextEditingController();
  final _regRecoveryCtrl = TextEditingController();

  final _forgotEmailCtrl = TextEditingController();
  final _resetCodeCtrl = TextEditingController();
  final _resetRecoveryCtrl = TextEditingController();
  final _newPassCtrl = TextEditingController();

  bool _busy = false;
  String? _error;
  String? _notice;

  @override
  void dispose() {
    _emailCtrl.dispose();
    _passCtrl.dispose();
    _regNameCtrl.dispose();
    _regEmailCtrl.dispose();
    _regPassCtrl.dispose();
    _regConfirmCtrl.dispose();
    _regRecoveryCtrl.dispose();
    _forgotEmailCtrl.dispose();
    _resetCodeCtrl.dispose();
    _resetRecoveryCtrl.dispose();
    _newPassCtrl.dispose();
    super.dispose();
  }

  void _switchMode(String next) {
    setState(() {
      _mode = next;
      _error = null;
      _notice = null;
      if (next == 'forgot') _forgotStep = 1;
    });
  }

  Future<void> _doLogin() async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final res = await ApiService.login(_emailCtrl.text.trim(), _passCtrl.text);
      widget.onAuthenticated(res.user, res.activeSession);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _doRegister() async {
    if (_regPassCtrl.text != _regConfirmCtrl.text) {
      setState(() => _error = widget.lang.t('পাসওয়ার্ড দুটি মেলেনি।', 'Passwords do not match.'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final res = await ApiService.register(
        name: _regNameCtrl.text.trim(),
        email: _regEmailCtrl.text.trim(),
        password: _regPassCtrl.text,
        recoveryAnswer: _regRecoveryCtrl.text.trim(),
      );
      widget.onAuthenticated(res.user, res.activeSession);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _doForgotRequest() async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final res = await ApiService.forgotPassword(_forgotEmailCtrl.text.trim());
      if (mounted) {
        setState(() {
          _notice = widget.lang.t(
            res['message_bn']?.toString() ?? 'রিসেট অনুরোধ পাঠানো হয়েছে।',
            res['message_en']?.toString() ?? 'Reset requested.',
          );
          _resetMethod = (res['has_recovery'] == true && res['email_sent'] != true) ? 'recovery' : 'code';
          _forgotStep = 2;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _doResetPassword() async {
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final res = await ApiService.resetPassword(
        email: _forgotEmailCtrl.text.trim(),
        code: _resetMethod == 'code' ? _resetCodeCtrl.text.trim() : null,
        recoveryAnswer: _resetMethod == 'recovery' ? _resetRecoveryCtrl.text.trim() : null,
        newPassword: _newPassCtrl.text,
      );
      if (mounted) {
        setState(() {
          _emailCtrl.text = _forgotEmailCtrl.text.trim();
          _passCtrl.clear();
          _resetCodeCtrl.clear();
          _resetRecoveryCtrl.clear();
          _newPassCtrl.clear();
          _mode = 'login';
          _notice = widget.lang.t(
            res['message_bn']?.toString() ?? 'পাসওয়ার্ড পরিবর্তন হয়েছে।',
            res['message_en']?.toString() ?? 'Password updated.',
          );
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(18, 16, 18, 30),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Calm editorial header
              Column(
                children: [
                  const InkIconTile(
                    icon: Icons.location_on_rounded,
                    size: 46,
                    iconSize: 22,
                    bg: AppColors.ink,
                    fg: AppColors.sun,
                  ),
                  const SizedBox(height: 14),
                  Text(
                    l.t('ত্রিশাল সহায়তা জরিপ', 'Trishal Field Survey'),
                    textAlign: TextAlign.center,
                    style: l.isBn
                        ? AppTheme.bn(23, weight: FontWeight.w700)
                        : AppTheme.geo(23, weight: FontWeight.w700, letterSpacing: -0.5),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    _mode == 'login'
                        ? l.t('অনুমোদিত ইমেইল ও পাসওয়ার্ড দিয়ে প্রবেশ করুন', 'Sign in with your email & password')
                        : _mode == 'register'
                            ? l.t('নতুন অ্যাকাউন্ট তৈরি করুন', 'Create your personal account')
                            : l.t('পাসওয়ার্ড পুনরুদ্ধার করুন', 'Recover your account'),
                    textAlign: TextAlign.center,
                    style: AppTheme.bn(13, color: AppColors.ash),
                  ),
                ],
              ),
              const SizedBox(height: 22),

              SoftCard(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (_mode != 'forgot') ...[
                      Container(
                        padding: const EdgeInsets.all(3.5),
                        decoration: BoxDecoration(
                          color: AppColors.mist,
                          borderRadius: BorderRadius.circular(99),
                          border: Border.all(color: AppColors.line),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: _segBtn(l.t('লগইন', 'Sign In'), _mode == 'login', () => _switchMode('login')),
                            ),
                            Expanded(
                              child: _segBtn(l.t('অ্যাকাউন্ট তৈরি', 'Create Account'), _mode == 'register', () => _switchMode('register')),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 18),
                    ],

                    if (_error != null) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.dangerSoft,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(_error!, style: AppTheme.bn(12, weight: FontWeight.w600, color: AppColors.danger)),
                      ),
                      const SizedBox(height: 12),
                    ],

                    if (_notice != null) ...[
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.emeraldSoft,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Text(_notice!, style: AppTheme.bn(12, weight: FontWeight.w600, color: AppColors.emerald)),
                      ),
                      const SizedBox(height: 12),
                    ],

                    if (_mode == 'login') ...[
                      TextField(
                        controller: _emailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        decoration: InputDecoration(
                          hintText: l.t('ইমেইল ঠিকানা', 'Email Address'),
                          prefixIcon: const Icon(Icons.mail_outline_rounded, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _passCtrl,
                        obscureText: _obscure,
                        decoration: InputDecoration(
                          hintText: l.t('পাসওয়ার্ড', 'Password'),
                          prefixIcon: const Icon(Icons.lock_outline_rounded, size: 18, color: AppColors.ash),
                          suffixIcon: IconButton(
                            onPressed: () => setState(() => _obscure = !_obscure),
                            icon: Icon(_obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 18, color: AppColors.ash),
                          ),
                        ),
                      ),
                      Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: () {
                            _forgotEmailCtrl.text = _emailCtrl.text.trim();
                            _switchMode('forgot');
                          },
                          child: Text(
                            l.t('পাসওয়ার্ড ভুলে গেছেন?', 'Forgot password?'),
                            style: AppTheme.bn(12, color: AppColors.ash),
                          ),
                        ),
                      ),
                      const SizedBox(height: 4),
                      ElevatedButton.icon(
                        onPressed: _busy ? null : _doLogin,
                        icon: const Icon(Icons.arrow_forward_rounded, size: 17),
                        iconAlignment: IconAlignment.end,
                        label: Text(_busy ? l.t('যাচাই হচ্ছে...', 'Signing in...') : l.t('প্রবেশ করুন', 'Continue')),
                      ),
                    ] else if (_mode == 'register') ...[
                      TextField(
                        controller: _regNameCtrl,
                        decoration: InputDecoration(
                          hintText: l.t('পূর্ণ নাম *', 'Full Name *'),
                          prefixIcon: const Icon(Icons.person_outline_rounded, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _regEmailCtrl,
                        keyboardType: TextInputType.emailAddress,
                        decoration: InputDecoration(
                          hintText: l.t('ইমেইল ঠিকানা *', 'Email Address *'),
                          prefixIcon: const Icon(Icons.mail_outline_rounded, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _regPassCtrl,
                              obscureText: true,
                              decoration: InputDecoration(hintText: l.t('পাসওয়ার্ড (৬+)', 'Password (6+)')),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _regConfirmCtrl,
                              obscureText: true,
                              decoration: InputDecoration(hintText: l.t('পুনরায় দিন', 'Confirm')),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _regRecoveryCtrl,
                        decoration: InputDecoration(
                          hintText: l.t('গোপন রিকভারি শব্দ (ঐচ্ছিক)', 'Recovery word (optional)'),
                          prefixIcon: const Icon(Icons.key_outlined, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 16),
                      ElevatedButton.icon(
                        onPressed: _busy ? null : _doRegister,
                        icon: const Icon(Icons.arrow_forward_rounded, size: 17),
                        iconAlignment: IconAlignment.end,
                        label: Text(_busy ? l.t('তৈরি হচ্ছে...', 'Creating...') : l.t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        l.t(
                          'আপনার ইমেইল আগে বা পরে অনুমোদিত হলে স্বয়ংক্রিয়ভাবে নির্ধারিত প্যানেল চালু হবে।',
                          'Your workspace opens automatically once your email is authorized.',
                        ),
                        textAlign: TextAlign.center,
                        style: AppTheme.bn(11.5, color: AppColors.ash),
                      ),
                    ] else ...[
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(l.t('পাসওয়ার্ড রিসেট', 'Reset Password'), style: AppTheme.bn(15, weight: FontWeight.w700)),
                          TextButton(
                            onPressed: () => _switchMode('login'),
                            child: Text(l.t('লগইনে ফিরুন', 'Back'), style: AppTheme.bn(12, color: AppColors.ash)),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      if (_forgotStep == 1) ...[
                        TextField(
                          controller: _forgotEmailCtrl,
                          keyboardType: TextInputType.emailAddress,
                          decoration: InputDecoration(hintText: l.t('নিবন্ধিত ইমেইল', 'Registered Email')),
                        ),
                        const SizedBox(height: 14),
                        ElevatedButton(
                          onPressed: _busy ? null : _doForgotRequest,
                          child: Text(_busy ? l.t('অপেক্ষা করুন...', 'Sending...') : l.t('রিসেট অনুরোধ পাঠান', 'Continue')),
                        ),
                      ] else ...[
                        Container(
                          padding: const EdgeInsets.all(3),
                          decoration: BoxDecoration(color: AppColors.mist, borderRadius: BorderRadius.circular(99)),
                          child: Row(
                            children: [
                              Expanded(child: _segBtn(l.t('৬ ডিজিট কোড', '6-Digit Code'), _resetMethod == 'code', () => setState(() => _resetMethod = 'code'))),
                              Expanded(child: _segBtn(l.t('রিকভারি শব্দ', 'Recovery Word'), _resetMethod == 'recovery', () => setState(() => _resetMethod = 'recovery'))),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                        if (_resetMethod == 'code')
                          TextField(
                            controller: _resetCodeCtrl,
                            keyboardType: TextInputType.number,
                            decoration: InputDecoration(hintText: l.t('৬ ডিজিটের রিসেট কোড', '6-Digit Reset Code')),
                          )
                        else
                          TextField(
                            controller: _resetRecoveryCtrl,
                            decoration: InputDecoration(hintText: l.t('গোপন রিকভারি শব্দ', 'Secret Recovery Word')),
                          ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _newPassCtrl,
                          obscureText: true,
                          decoration: InputDecoration(hintText: l.t('নতুন পাসওয়ার্ড (৬+)', 'New Password (6+)')),
                        ),
                        const SizedBox(height: 14),
                        ElevatedButton(
                          onPressed: _busy ? null : _doResetPassword,
                          child: Text(_busy ? l.t('আপডেট হচ্ছে...', 'Updating...') : l.t('নতুন পাসওয়ার্ড সেট করুন', 'Set New Password')),
                        ),
                      ],
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _segBtn(String label, bool active, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(vertical: 9),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: active ? AppColors.ink : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(
          label,
          style: AppTheme.bn(12, weight: FontWeight.w700, color: active ? AppColors.pureWhite : AppColors.ash),
        ),
      ),
    );
  }
}
