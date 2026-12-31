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
      final res = await ApiService.login(phone ?? _phoneCtrl.text, pin ?? _pinCtrl.text);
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
        padding: const EdgeInsets.all(16),
        child: BracketCard(
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Login / Register Switch
              Row(
                children: [
                  Expanded(
                    child: InkWell(
                      onTap: () => setState(() {
                        _isRegister = false;
                        _error = null;
                        _pendingNotice = null;
                      }),
                      child: Container(
                        padding: const EdgeInsets.symmetric(vertical: 10),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: !_isRegister ? AppColors.pureWhite : AppColors.obsidian,
                          border: Border.all(color: AppColors.hairline),
                        ),
                        child: Text(
                          l.t('লগইন', 'Login'),
                          style: AppTheme.bn(12, weight: FontWeight.w700, color: !_isRegister ? AppColors.obsidian : AppColors.muted),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: InkWell(
                      onTap: () => setState(() {
                        _isRegister = true;
                        _error = null;
                        _pendingNotice = null;
                      }),
                      child: Container(
                        padding: const EdgeInsets.symmetric(vertical: 10),
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: _isRegister ? AppColors.pureWhite : AppColors.obsidian,
                          border: Border.all(color: AppColors.hairline),
                        ),
                        child: Text(
                          l.t('অ্যাকাউন্ট তৈরি', 'Create Account'),
                          style: AppTheme.bn(12, weight: FontWeight.w700, color: _isRegister ? AppColors.obsidian : AppColors.muted),
                        ),
                      ),
                    ),
                  ),
                ],
              ),

              if (_error != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(9),
                  decoration: BoxDecoration(color: const Color(0xFF1A120D), border: Border.all(color: AppColors.signal)),
                  child: Text(_error!, style: AppTheme.bn(12, color: AppColors.signal)),
                ),
              ],

              if (_pendingNotice != null) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(color: AppColors.graphite, border: Border.all(color: AppColors.borderStrong)),
                  child: Text(_pendingNotice!, style: AppTheme.bn(12, color: AppColors.white)),
                ),
              ],

              const SizedBox(height: 16),

              if (!_isRegister) ...[
                TextField(controller: _phoneCtrl, decoration: InputDecoration(hintText: l.t('মোবাইল নম্বর', 'Phone Number'))),
                const SizedBox(height: 10),
                TextField(controller: _pinCtrl, obscureText: true, decoration: InputDecoration(hintText: l.t('পিন', 'PIN'))),
                const SizedBox(height: 14),
                ElevatedButton.icon(
                  onPressed: _busy ? null : () => _doLogin(),
                  icon: const Icon(Icons.arrow_forward, size: 16),
                  iconAlignment: IconAlignment.end,
                  label: Text(_busy ? l.t('যাচাই হচ্ছে...', 'Signing in...') : l.t('লগইন করুন', 'Sign In')),
                ),
                const Divider(color: AppColors.hairline, height: 26),
                Text(l.t('ডেমো অ্যাক্সেস', 'DEMO ACCOUNTS'), style: AppTheme.geo(10, color: AppColors.muted)),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: InkWell(
                        onTap: () => _doLogin('01700000000', '1234'),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFF15110E),
                            border: Border.all(color: AppColors.signal.withValues(alpha: 0.6)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('অ্যাডমিন', 'Admin'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.signal)),
                              Text('01700000000', style: AppTheme.geo(10, color: AppColors.muted)),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: InkWell(
                        onTap: () => _doLogin('01711000001', '1234'),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('সাধারণ কর্মী', 'Field User'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                              Text('01711000001', style: AppTheme.geo(10, color: AppColors.muted)),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ] else ...[
                // Role Picker
                Row(
                  children: [
                    Expanded(
                      child: InkWell(
                        onTap: () => setState(() => _regRole = 'worker'),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: _regRole == 'worker' ? AppColors.graphite : AppColors.obsidian,
                            border: Border.all(color: _regRole == 'worker' ? AppColors.pureWhite : AppColors.hairline),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('সাধারণ কর্মী', 'Normal User'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                              Text(l.t('সরাসরি ডাটা এন্ট্রি', 'Instant entry'), style: AppTheme.bn(10, color: AppColors.muted)),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: InkWell(
                        onTap: () => setState(() => _regRole = 'admin'),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: _regRole == 'admin' ? const Color(0xFF1A120D) : AppColors.obsidian,
                            border: Border.all(color: _regRole == 'admin' ? AppColors.signal : AppColors.hairline),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('অ্যাডমিন', 'Admin'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.signal)),
                              Text(l.t('অনুমোদন সাপেক্ষে', 'Approval req.'), style: AppTheme.bn(10, color: AppColors.muted)),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(controller: _regNameCtrl, decoration: InputDecoration(hintText: l.t('পূর্ণ নাম *', 'Full Name *'))),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(child: TextField(controller: _regPhoneCtrl, decoration: InputDecoration(hintText: l.t('মোবাইল *', 'Phone *')))),
                    const SizedBox(width: 8),
                    Expanded(child: TextField(controller: _regPinCtrl, obscureText: true, decoration: InputDecoration(hintText: l.t('পিন (৪+) *', 'PIN (4+) *')))),
                  ],
                ),
                if (_regRole == 'worker' && _areas.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        flex: 3,
                        child: Container(
                          height: 38,
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                          child: DropdownButtonHideUnderline(
                            child: DropdownButton<String>(
                              value: _regAreaId,
                              isExpanded: true,
                              dropdownColor: AppColors.carbon,
                              items: _areas.map((a) => DropdownMenuItem(value: a.id, child: Text(l.areaName(a), overflow: TextOverflow.ellipsis))).toList(),
                              onChanged: (v) {
                                if (v != null) setState(() { _regAreaId = v; _regWard = 1; });
                              },
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        flex: 2,
                        child: Container(
                          height: 38,
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                          child: DropdownButtonHideUnderline(
                            child: DropdownButton<int>(
                              value: _regWard.clamp(1, wardCount),
                              isExpanded: true,
                              dropdownColor: AppColors.carbon,
                              items: List.generate(wardCount, (i) => DropdownMenuItem(value: i + 1, child: Text(l.wardLabel(i + 1)))),
                              onChanged: (v) {
                                if (v != null) setState(() => _regWard = v);
                              },
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
                if (_regRole == 'admin') ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFF15100C),
                      border: Border.all(color: AppColors.signal.withValues(alpha: 0.45)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l.t('অ্যাডমিন পারমিশন ভেরিফিকেশন', 'Admin Permission Verification'), style: AppTheme.bn(11, weight: FontWeight.w700, color: AppColors.signal)),
                        const SizedBox(height: 8),
                        TextField(controller: _regReasonCtrl, decoration: InputDecoration(hintText: l.t('পরিচয় / দায়িত্ব', 'Role / Reason'))),
                        const SizedBox(height: 8),
                        TextField(controller: _regInviteCtrl, decoration: InputDecoration(hintText: l.t('ইনভাইট কোড (ঐচ্ছিক)', 'Invite Code (optional)'))),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                ElevatedButton.icon(
                  onPressed: _busy ? null : _doRegister,
                  icon: const Icon(Icons.arrow_forward, size: 16),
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
      ),
    );
  }
}
