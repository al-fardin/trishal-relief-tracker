import 'package:flutter/material.dart';
import 'api_service.dart';
import 'config.dart';
import 'i18n.dart';
import 'models.dart';
import 'screens/admin_screen.dart';
import 'screens/auth_screen.dart';
import 'screens/field_screen.dart';
import 'theme.dart';
import 'update_service.dart';
import 'widgets/update_dialog.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await AppConfig.load();
  await ApiService.loadSessionPrefs();
  final lang = LangController();
  await lang.load();
  ApiService.startKeepAlivePing();
  runApp(TrishalSurveyApp(lang: lang));
}

class TrishalSurveyApp extends StatelessWidget {
  final LangController lang;
  const TrishalSurveyApp({super.key, required this.lang});

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: lang,
      builder: (_, __) => MaterialApp(
        debugShowCheckedModeBanner: false,
        title: lang.t('ত্রিশাল সহায়তা জরিপ', 'Trishal Field Survey'),
        theme: AppTheme.buildTheme(),
        home: HomeShell(lang: lang),
      ),
    );
  }
}

class HomeShell extends StatefulWidget {
  final LangController lang;
  const HomeShell({super.key, required this.lang});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  AuthUserModel? _user;
  SessionModel? _initialSession;
  bool _restoring = true;
  bool _checkingAccess = false;

  @override
  void initState() {
    super.initState();
    _restoreAuth();
    WidgetsBinding.instance.addPostFrameCallback((_) => _checkForLiveUpdate(silent: true));
  }

  Future<void> _checkForLiveUpdate({bool silent = true}) async {
    final info = await UpdateService.checkForUpdate();
    if (!mounted) return;
    if (info != null && info.hasUpdate) {
      showDialog(
        context: context,
        barrierDismissible: false,
        builder: (_) => UpdateDialog(lang: widget.lang, info: info),
      );
    } else if (!silent) {
      final ver = info?.currentVersion ?? await UpdateService.getCurrentVersion();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          backgroundColor: AppColors.ink,
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          content: Text(
            widget.lang.t('সর্বশেষ সংস্করণ (v$ver) ইনস্টল আছে।', 'Already on latest version (v$ver).'),
            style: AppTheme.bn(12, color: AppColors.pureWhite),
          ),
        ),
      );
    }
  }

  Future<void> _restoreAuth() async {
    if (ApiService.authToken.isEmpty) {
      if (mounted) setState(() => _restoring = false);
      return;
    }
    try {
      final res = await ApiService.me();
      if (mounted) {
        setState(() {
          _user = res.user;
          _initialSession = res.activeSession;
          _restoring = false;
          _checkingAccess = false;
        });
      }
    } catch (_) {
      await ApiService.setAuthToken('');
      await ApiService.setWorkspaceOverride('');
      if (mounted) {
        setState(() {
          _user = null;
          _initialSession = null;
          _restoring = false;
          _checkingAccess = false;
        });
      }
    }
  }

  void _handleAuthenticated(AuthUserModel user, SessionModel? activeSession) {
    setState(() {
      _user = user;
      _initialSession = activeSession;
    });
  }

  Future<void> _logout() async {
    await ApiService.setAuthToken('');
    await ApiService.setWorkspaceOverride('');
    setState(() {
      _user = null;
      _initialSession = null;
    });
  }

  void _openServerDialog() {
    final ctrl = TextEditingController(text: AppConfig.baseUrl);
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.pureWhite,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22)),
        title: Text(widget.lang.t('সার্ভার URL ও আপডেট', 'Server URL & Update'), style: AppTheme.bn(16, weight: FontWeight.w700)),
        content: TextField(controller: ctrl, decoration: const InputDecoration(hintText: 'https://...onrender.com')),
        actions: [
          TextButton(
            onPressed: () {
              Navigator.pop(ctx);
              _checkForLiveUpdate(silent: false);
            },
            child: Text(widget.lang.t('আপডেট চেক', 'Check Update'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.ink)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(widget.lang.t('বাতিল', 'Cancel'), style: AppTheme.bn(12, color: AppColors.ash)),
          ),
          ElevatedButton(
            onPressed: () async {
              await AppConfig.setBaseUrl(ctrl.text);
              if (ctx.mounted) Navigator.pop(ctx);
              setState(() {});
            },
            child: Text(widget.lang.t('সেভ', 'Save')),
          ),
        ],
      ),
    );
  }

  String _roleLabel(AuthUserModel u, LangController l) {
    if (u.isSuperAdmin) return l.t('সুপার অ্যাডমিন', 'Super Admin');
    if (u.isAdmin) return l.t('অ্যাডমিন', 'Admin');
    if (u.isSubAdmin) return l.t('সাব-অ্যাডমিন', 'Sub-Admin');
    if (u.isWorker) return l.t('ফিল্ড কর্মী', 'Field Worker');
    return l.t('অপেক্ষমাণ', 'Pending');
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    return Scaffold(
      backgroundColor: AppColors.mist,
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(60),
        child: Container(
          decoration: const BoxDecoration(
            color: AppColors.mist,
            border: Border(bottom: BorderSide(color: AppColors.line)),
          ),
          child: SafeArea(
            bottom: false,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  GestureDetector(
                    onLongPress: _openServerDialog,
                    child: const InkIconTile(
                      icon: Icons.location_on_rounded,
                      size: 36,
                      iconSize: 18,
                      bg: AppColors.ink,
                      fg: AppColors.sun,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: GestureDetector(
                      onLongPress: _openServerDialog,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(
                            l.t('ত্রিশাল সহায়তা জরিপ', 'Trishal Survey'),
                            overflow: TextOverflow.ellipsis,
                            style: l.isBn
                                ? AppTheme.bn(15, weight: FontWeight.w700)
                                : AppTheme.geo(14.5, weight: FontWeight.w700),
                          ),
                          if (_user != null)
                            Text(
                              '${_roleLabel(_user!, l)} · ${_user!.workspaceName ?? _user!.email}',
                              overflow: TextOverflow.ellipsis,
                              style: AppTheme.bn(11, color: AppColors.ash),
                            ),
                        ],
                      ),
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.all(2.5),
                    decoration: BoxDecoration(
                      color: AppColors.pureWhite,
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(color: AppColors.line),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        _langBtn('bn', 'বাংলা'),
                        _langBtn('en', 'EN'),
                      ],
                    ),
                  ),
                  if (_user != null) ...[
                    const SizedBox(width: 8),
                    InkWell(
                      onTap: _logout,
                      borderRadius: BorderRadius.circular(99),
                      child: Container(
                        width: 34,
                        height: 34,
                        decoration: BoxDecoration(
                          color: AppColors.pureWhite,
                          shape: BoxShape.circle,
                          border: Border.all(color: AppColors.line),
                        ),
                        child: const Icon(Icons.logout_rounded, size: 16, color: AppColors.ink),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
      body: _restoring
          ? const Center(child: CircularProgressIndicator(color: AppColors.ink, strokeWidth: 2))
          : _user == null
              ? AuthScreen(lang: l, onAuthenticated: _handleAuthenticated)
              : _user!.isUnassigned
                  ? _buildPendingAccessView(l, _user!)
                  : (_user!.isWorker
                      ? FieldScreen(lang: l, user: _user!, initialSession: _initialSession)
                      : AdminScreen(lang: l, user: _user!)),
    );
  }

  Widget _buildPendingAccessView(LangController l, AuthUserModel u) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: SoftCard(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 48,
                  height: 48,
                  decoration: BoxDecoration(color: AppColors.sunSoft, borderRadius: BorderRadius.circular(16)),
                  child: const Icon(Icons.schedule_rounded, color: Color(0xFF9A6F00), size: 24),
                ),
                const SizedBox(height: 14),
                Text(l.t('অ্যাক্সেস অনুমোদনের অপেক্ষায়', 'Awaiting Workspace Access'), style: AppTheme.bn(18, weight: FontWeight.w700)),
                const SizedBox(height: 8),
                Text(
                  l.t(
                    'আপনার অ্যাকাউন্ট তৈরি হয়েছে। সুপার অ্যাডমিন অথবা আপনার অ্যাডমিন এই ইমেইলে অ্যাক্সেস দিলেই আপনার নির্ধারিত প্যানেল চালু হয়ে যাবে।',
                    'Your account is active. Once the Super Admin or your Workspace Admin authorizes this email, your dashboard will unlock automatically.',
                  ),
                  textAlign: TextAlign.center,
                  style: AppTheme.bn(12.5, color: AppColors.ash),
                ),
                const SizedBox(height: 14),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(14)),
                  alignment: Alignment.center,
                  child: Text(u.email, style: AppTheme.geo(13, weight: FontWeight.w600)),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: _checkingAccess
                            ? null
                            : () {
                                setState(() => _checkingAccess = true);
                                _restoreAuth();
                              },
                        icon: const Icon(Icons.refresh_rounded, size: 16),
                        label: Text(l.t('অ্যাক্সেস যাচাই', 'Check Access')),
                      ),
                    ),
                    const SizedBox(width: 8),
                    OutlinedButton(
                      onPressed: _logout,
                      child: Text(l.t('লগআউট', 'Logout')),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _langBtn(String code, String label) {
    final active = widget.lang.lang == code;
    return InkWell(
      onTap: () => widget.lang.setLang(code),
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4.5),
        decoration: BoxDecoration(
          color: active ? AppColors.ink : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(
          label,
          style: AppTheme.geo(
            10,
            weight: active ? FontWeight.w700 : FontWeight.w500,
            color: active ? AppColors.pureWhite : AppColors.ash,
          ),
        ),
      ),
    );
  }
}
