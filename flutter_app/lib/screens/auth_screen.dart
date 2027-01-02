import 'package:flutter/material.dart';
import '../api_service.dart';
import '../i18n.dart';
import '../models.dart';
import '../theme.dart';

class AuthScreen extends StatefulWidget {
  final LangController lang;
  final void Function(WorkerModel user, SessionModel? activeSession) onAuthenticated;

  const AuthScreen({super.key, required this.lang, required this.onAuthenticated});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  bool _isRegister = false;
  String _regRole = 'worker'; // worker | admin
  List<AreaModel> _areas = [];
  String _regAreaId = 'trishal-pourashava';
  int _regWard = 1;

  final _phoneCtrl = TextEditingController();
  final _pinCtrl = TextEditingController();
  final _regNameCtrl = TextEditingController();
  final _regPhoneCtrl = TextEditingController();
  final _regPinCtrl = TextEditingController();
  final _regReasonCtrl = TextEditingController();
  final _regInviteCtrl = TextEditingController();

  bool _busy = false;
  String? _error;
  String? _pendingNotice;

  @override
  void initState() {
    super.initState();
    ApiService.getAreas().then((list) {
      if (mounted) setState(() => _areas = list);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _pinCtrl.dispose();
    _regNameCtrl.dispose();
    _regPhoneCtrl.dispose();
    _regPinCtrl.dispose();
    _regReasonCtrl.dispose();
    _regInviteCtrl.dispose();
    super.dispose();
  }

  AreaModel? get _selectedArea {
    for (final a in _areas) {
      if (a.id == _regAreaId) return a;
    }
    return null;
  }

  Future<void> _doLogin([String? phone, String? pin]) async {
    setState(() {
      _busy = true;
      _error = null;
      _pendingNotice = null;
    });
    try {
      final res = await ApiService.login(phone ?? _phoneCtrl.text.trim(), pin ?? _pinCtrl.text.trim());
      widget.onAuthenticated(res.user, res.activeSession);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _doRegister() async {
    setState(() {
      _busy = true;
      _error = null;
      _pendingNotice = null;
    });
    try {
      final res = await ApiService.register(
        name: _regNameCtrl.text.trim(),
        phone: _regPhoneCtrl.text.trim(),
        pin: _regPinCtrl.text.trim(),
        role: _regRole,
        assignedAreaId: _regAreaId,
        assignedWardNo: _regWard,
        inviteCode: _regRole == 'admin' ? _regInviteCtrl.text.trim() : '',
        requestNote: _regRole == 'admin' ? _regReasonCtrl.text.trim() : '',
      );
      if (res['status'] == 'pending') {
        setState(() {
          _pendingNotice = widget.lang.t(
            res['message_bn']?.toString() ?? 'অ্যাডমিন অনুমোদনের অনুরোধ পাঠানো হয়েছে।',
            res['message_en']?.toString() ?? 'Admin request sent. Wait for approval.',
          );
          _regNameCtrl.clear();
          _regPhoneCtrl.clear();
          _regPinCtrl.clear();
          _regReasonCtrl.clear();
          _regInviteCtrl.clear();
        });
      } else if (res['user'] != null) {
        final u = WorkerModel.fromJson(Map<String, dynamic>.from(res['user'] as Map));
        widget.onAuthenticated(u, null);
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
    final wardCount = _selectedArea?.wards ?? 9;

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Reference-style Minimal Hero Title
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      l.t('ত্রিশাল উপজেলা\nস্বচ্ছ সহায়তা জরিপ', 'Trishal Upazila\nField Relief Survey'),
                      style: l.isBn
                          ? AppTheme.bn(26, weight: FontWeight.w700)
                          : AppTheme.geo(26, weight: FontWeight.w700, letterSpacing: -0.6),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      l.t('অ্যাকাউন্ট লগইন অথবা নতুন অ্যাকাউন্ট তৈরি করুন', 'Sign in or create an account to continue'),
                      style: AppTheme.bn(13, color: AppColors.ash),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 18),

              SoftCard(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    // Segmented Capsule Switch: Login | Create Account
                    Container(
                      padding: const EdgeInsets.all(4),
                      decoration: BoxDecoration(
                        color: AppColors.mist,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: _segmentTab(
                              label: l.t('লগইন', 'Login'),
                              active: !_isRegister,
                              onTap: () => setState(() {
                                _isRegister = false;
                                _error = null;
                                _pendingNotice = null;
                              }),
                            ),
                          ),
                          Expanded(
                            child: _segmentTab(
                              label: l.t('অ্যাকাউন্ট তৈরি', 'Create Account'),
                              active: _isRegister,
                              onTap: () => setState(() {
                                _isRegister = true;
                                _error = null;
                                _pendingNotice = null;
                              }),
                            ),
                          ),
                        ],
                      ),
                    ),

                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.dangerSoft,
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: Text(_error!, style: AppTheme.bn(12, weight: FontWeight.w600, color: AppColors.danger)),
                      ),
                    ],

                    if (_pendingNotice != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.sunSoft,
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: Text(_pendingNotice!, style: AppTheme.bn(12, weight: FontWeight.w600, color: AppColors.ink)),
                      ),
                    ],

                    const SizedBox(height: 18),

                    if (!_isRegister) ...[
                      TextField(
                        controller: _phoneCtrl,
                        keyboardType: TextInputType.phone,
                        decoration: InputDecoration(
                          hintText: l.t('মোবাইল নম্বর', 'Phone Number'),
                          prefixIcon: const Icon(Icons.phone_outlined, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _pinCtrl,
                        obscureText: true,
                        keyboardType: TextInputType.number,
                        decoration: InputDecoration(
                          hintText: l.t('পিন নম্বর', 'PIN'),
                          prefixIcon: const Icon(Icons.lock_outline_rounded, size: 18, color: AppColors.ash),
                        ),
                      ),
                      const SizedBox(height: 16),
                      ElevatedButton.icon(
                        onPressed: _busy ? null : () => _doLogin(),
                        icon: const Icon(Icons.arrow_forward_rounded, size: 18),
                        iconAlignment: IconAlignment.end,
                        label: Text(_busy ? l.t('যাচাই হচ্ছে...', 'Signing in...') : l.t('লগইন করুন', 'Sign In')),
                      ),
                      const SizedBox(height: 18),
                      Row(
                        children: [
                          const Expanded(child: Divider(color: AppColors.line)),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            child: Text(l.t('দ্রুত ডেমো লগইন', 'DEMO ACCESS'), style: AppTheme.geo(10, weight: FontWeight.w600, color: AppColors.ash)),
                          ),
                          const Expanded(child: Divider(color: AppColors.line)),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: InkWell(
                              onTap: _busy ? null : () => _doLogin('01700000000', '1234'),
                              borderRadius: BorderRadius.circular(18),
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: AppColors.ink,
                                  borderRadius: BorderRadius.circular(18),
                                ),
                                child: Row(
                                  children: [
                                    Container(
                                      width: 32,
                                      height: 32,
                                      decoration: BoxDecoration(
                                        color: AppColors.sun,
                                        borderRadius: BorderRadius.circular(10),
                                      ),
                                      child: const Icon(Icons.shield_outlined, size: 17, color: AppColors.ink),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(l.t('অ্যাডমিন', 'Admin'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.pureWhite)),
                                          Text('01700000000', style: AppTheme.geo(9.5, color: AppColors.sun)),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: InkWell(
                              onTap: _busy ? null : () => _doLogin('01711000001', '1234'),
                              borderRadius: BorderRadius.circular(18),
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: AppColors.surface,
                                  borderRadius: BorderRadius.circular(18),
                                  border: Border.all(color: AppColors.line),
                                ),
                                child: Row(
                                  children: [
                                    const InkIconTile(
                                      icon: Icons.person_outline_rounded,
                                      size: 32,
                                      iconSize: 17,
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(l.t('কর্মী', 'Field User'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                                          Text('01711000001', style: AppTheme.geo(9.5, color: AppColors.ash)),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ] else ...[
                      // Role Picker Cards
                      Row(
                        children: [
                          Expanded(
                            child: _roleOption(
                              selected: _regRole == 'worker',
                              icon: Icons.edit_note_rounded,
                              title: l.t('সাধারণ কর্মী', 'Normal User'),
                              subtitle: l.t('সরাসরি ডাটা এন্ট্রি', 'Instant entry'),
                              onTap: () => setState(() => _regRole = 'worker'),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: _roleOption(
                              selected: _regRole == 'admin',
                              icon: Icons.admin_panel_settings_outlined,
                              title: l.t('অ্যাডমিন', 'Admin'),
                              subtitle: l.t('অনুমোদন সাপেক্ষে', 'Approval req.'),
                              accentYellow: true,
                              onTap: () => setState(() => _regRole = 'admin'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      TextField(controller: _regNameCtrl, decoration: InputDecoration(hintText: l.t('পূর্ণ নাম *', 'Full Name *'))),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _regPhoneCtrl,
                              keyboardType: TextInputType.phone,
                              decoration: InputDecoration(hintText: l.t('মোবাইল *', 'Phone *')),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _regPinCtrl,
                              obscureText: true,
                              keyboardType: TextInputType.number,
                              decoration: InputDecoration(hintText: l.t('পিন (৪+) *', 'PIN (4+) *')),
                            ),
                          ),
                        ],
                      ),
                      if (_regRole == 'worker' && _areas.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            Expanded(
                              flex: 3,
                              child: _pillDropdown<String>(
                                value: _regAreaId,
                                items: _areas
                                    .map((a) => DropdownMenuItem(value: a.id, child: Text(l.areaName(a), overflow: TextOverflow.ellipsis)))
                                    .toList(),
                                onChanged: (v) {
                                  if (v != null) {
                                    setState(() {
                                      _regAreaId = v;
                                      _regWard = 1;
                                    });
                                  }
                                },
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              flex: 2,
                              child: _pillDropdown<int>(
                                value: _regWard.clamp(1, wardCount),
                                items: List.generate(wardCount, (i) => DropdownMenuItem(value: i + 1, child: Text(l.wardLabel(i + 1)))),
                                onChanged: (v) {
                                  if (v != null) setState(() => _regWard = v);
                                },
                              ),
                            ),
                          ],
                        ),
                      ],
                      if (_regRole == 'admin') ...[
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: AppColors.sunSoft,
                            borderRadius: BorderRadius.circular(18),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('অ্যাডমিন পারমিশন ভেরিফিকেশন', 'Admin Permission Verification'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                              const SizedBox(height: 8),
                              TextField(controller: _regReasonCtrl, decoration: InputDecoration(fillColor: AppColors.pureWhite, hintText: l.t('পরিচয় / দায়িত্ব', 'Role / Reason'))),
                              const SizedBox(height: 8),
                              TextField(controller: _regInviteCtrl, decoration: InputDecoration(fillColor: AppColors.pureWhite, hintText: l.t('ইনভাইট কোড (ঐচ্ছিক)', 'Invite Code (optional)'))),
                            ],
                          ),
                        ),
                      ],
                      const SizedBox(height: 16),
                      ElevatedButton.icon(
                        onPressed: _busy ? null : _doRegister,
                        icon: const Icon(Icons.arrow_forward_rounded, size: 18),
                        iconAlignment: IconAlignment.end,
                        label: Text(
                          _busy
                              ? l.t('প্রক্রিয়াধীন...', 'Creating...')
                              : (_regRole == 'admin' ? l.t('অ্যাডমিন অনুরোধ পাঠান', 'Request Admin Access') : l.t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')),
                        ),
                      ),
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

  Widget _segmentTab({required String label, required bool active, required VoidCallback onTap}) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(vertical: 10),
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

  Widget _roleOption({
    required bool selected,
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
    bool accentYellow = false,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(18),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected ? AppColors.ink : AppColors.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: selected ? AppColors.ink : AppColors.line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                color: selected ? (accentYellow ? AppColors.sun : AppColors.inkSoft) : AppColors.pureWhite,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(
                icon,
                size: 17,
                color: selected ? (accentYellow ? AppColors.ink : AppColors.pureWhite) : AppColors.ink,
              ),
            ),
            const SizedBox(height: 8),
            Text(title, style: AppTheme.bn(12, weight: FontWeight.w700, color: selected ? AppColors.pureWhite : AppColors.ink)),
            Text(subtitle, style: AppTheme.bn(10, color: selected ? AppColors.sun : AppColors.ash)),
          ],
        ),
      ),
    );
  }

  Widget _pillDropdown<T>({
    required T value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?> onChanged,
  }) {
    return Container(
      height: 44,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.line),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.pureWhite,
          style: AppTheme.bn(12),
          items: items,
          onChanged: onChanged,
        ),
      ),
    );
  }
}
