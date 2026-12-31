import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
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
        title: lang.t('ত্রিশাল সহায়তা জরিপ', 'TRISHAL SURVEY'),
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
  static const _authPrefKey = 'trishal_fl_auth_user_v1';

  WorkerModel? _user;
  SessionModel? _initialSession;
  bool _restoring = true;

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
          backgroundColor: AppColors.carbon,
          content: Text(
            widget.lang.t('সর্বশেষ সংস্করণ (v$ver) ইনস্টল আছে।', 'Already on latest version (v$ver).'),
            style: AppTheme.bn(12),
          ),
        ),
      );
    }
  }

  Future<void> _restoreAuth() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_authPrefKey);
      if (raw != null && raw.isNotEmpty) {
        final decoded = jsonDecode(raw) as Map<String, dynamic>;
        _user = WorkerModel.fromJson(decoded);
      }
    } catch (_) {}
    if (mounted) setState(() => _restoring = false);
  }

  Future<void> _handleAuthenticated(WorkerModel user, SessionModel? activeSession) async {
    setState(() {
      _user = user;
      _initialSession = activeSession;
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _authPrefKey,
      jsonEncode({
        'id': user.id,
        'name': user.name,
        'phone': user.phone,
        'role': user.role,
        'admin_status': user.adminStatus,
        'assigned_area_id': user.assignedAreaId,
        'assigned_ward_no': user.assignedWardNo,
        'area_name_bn': user.areaNameBn,
        'area_name_en': user.areaNameEn,
        'area_center_lat': user.areaCenterLat,
        'area_center_lng': user.areaCenterLng,
      }),
    );
  }

  Future<void> _logout() async {
    setState(() {
      _user = null;
      _initialSession = null;
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_authPrefKey);
  }

  void _openServerDialog() {
    final ctrl = TextEditingController(text: AppConfig.baseUrl);
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.carbon,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.zero,
          side: BorderSide(color: AppColors.borderStrong),
        ),
        title: Text(widget.lang.t('সার্ভার URL', 'Server URL'), style: AppTheme.bn(15, weight: FontWeight.w700)),
        content: TextField(controller: ctrl, decoration: const InputDecoration(hintText: 'https://...onrender.com')),
        actions: [
          TextButton(
            onPressed: () {
              Navigator.pop(ctx);
              _checkForLiveUpdate(silent: false);
            },
            child: Text(widget.lang.t('আপডেট চেক', 'Check Update'), style: const TextStyle(color: AppColors.signal)),
          ),
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(widget.lang.t('বাতিল', 'Cancel'))),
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

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    return Scaffold(
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(48),
        child: Container(
          decoration: const BoxDecoration(
            color: AppColors.obsidian,
            border: Border(bottom: BorderSide(color: AppColors.hairline)),
          ),
          child: SafeArea(
            bottom: false,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Container(width: 7, height: 7, color: AppColors.signal),
                  const SizedBox(width: 8),
                  Expanded(
                    child: GestureDetector(
                      onLongPress: _openServerDialog,
                      child: Text(
                        l.t('ত্রিশাল সহায়তা জরিপ', 'TRISHAL SURVEY'),
                        overflow: TextOverflow.ellipsis,
                        style: l.isBn
                            ? AppTheme.bn(15, weight: FontWeight.w700)
                            : AppTheme.geo(14, weight: FontWeight.w600, letterSpacing: 0.4),
                      ),
                    ),
                  ),
                  if (_user != null) ...[
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(border: Border.all(color: AppColors.hairline)),
                      child: Text(
                        _user!.role == 'admin' ? l.t('অ্যাডমিন', 'ADMIN') : l.t('কর্মী', 'USER'),
                        style: AppTheme.geo(9, color: AppColors.signal),
                      ),
                    ),
                    const SizedBox(width: 8),
                  ],
                  // BN | EN Toggle
                  Container(
                    decoration: BoxDecoration(border: Border.all(color: AppColors.borderStrong)),
                    child: Row(
                      children: [
                        _langBtn('bn', 'বাংলা'),
                        _langBtn('en', 'EN'),
                      ],
                    ),
                  ),
                  if (_user != null) ...[
                    const SizedBox(width: 6),
                    InkWell(
                      onTap: _logout,
                      child: Container(
                        padding: const EdgeInsets.all(5),
                        decoration: BoxDecoration(border: Border.all(color: AppColors.hairline)),
                        child: const Icon(Icons.logout, size: 15, color: AppColors.white),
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
          ? const Center(child: CircularProgressIndicator(color: AppColors.signal, strokeWidth: 1.8))
          : _user == null
              ? AuthScreen(lang: l, onAuthenticated: _handleAuthenticated)
              : (_user!.role == 'admin'
                  ? AdminScreen(lang: l)
                  : FieldScreen(lang: l, user: _user!, initialSession: _initialSession)),
    );
  }

  Widget _langBtn(String code, String label) {
    final active = widget.lang.lang == code;
    return InkWell(
      onTap: () => widget.lang.setLang(code),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
        color: active ? AppColors.pureWhite : Colors.transparent,
        child: Text(
          label,
          style: AppTheme.geo(10, weight: active ? FontWeight.w700 : FontWeight.w400, color: active ? AppColors.obsidian : AppColors.muted),
        ),
      ),
    );
  }
}
