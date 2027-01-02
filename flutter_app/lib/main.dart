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
          backgroundColor: AppColors.ink,
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          content: Text(
            widget.lang.t('সর্বশেষ সংস্করণ (v$ver) ইনস্টল আছে।', 'Already on latest version (v$ver).'),
            style: AppTheme.bn(12, color: AppColors.pureWhite),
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
        backgroundColor: AppColors.pureWhite,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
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

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    return Scaffold(
      backgroundColor: AppColors.mist,
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(62),
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 8, 14, 4),
            child: Row(
              children: [
                GestureDetector(
                  onLongPress: _openServerDialog,
                  child: const InkIconTile(
                    icon: Icons.location_on_rounded,
                    size: 38,
                    iconSize: 19,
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
                          l.t('ত্রিশাল সহায়তা জরিপ', 'TRISHAL SURVEY'),
                          overflow: TextOverflow.ellipsis,
                          style: l.isBn
                              ? AppTheme.bn(15, weight: FontWeight.w700)
                              : AppTheme.geo(14, weight: FontWeight.w700),
                        ),
                        if (_user != null)
                          Text(
                            _user!.role == 'admin'
                                ? '${l.t('অ্যাডমিন প্যানেল', 'Admin Panel')} · ${_user!.name}'
                                : '${l.t('ফিল্ড কর্মী', 'Field User')} · ${_user!.name}',
                            overflow: TextOverflow.ellipsis,
                            style: AppTheme.bn(11, color: AppColors.ash),
                          ),
                      ],
                    ),
                  ),
                ),
                // BN | EN Capsule Pill Toggle
                Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: AppColors.pureWhite,
                    borderRadius: BorderRadius.circular(99),
                    boxShadow: const [
                      BoxShadow(color: Color(0x0F1C1C2B), blurRadius: 10, offset: Offset(0, 3)),
                    ],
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
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color: AppColors.pureWhite,
                        borderRadius: BorderRadius.circular(14),
                        boxShadow: const [
                          BoxShadow(color: Color(0x0F1C1C2B), blurRadius: 10, offset: Offset(0, 3)),
                        ],
                      ),
                      child: const Icon(Icons.logout_rounded, size: 17, color: AppColors.ink),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
      body: _restoring
          ? const Center(child: CircularProgressIndicator(color: AppColors.ink, strokeWidth: 2.2))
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
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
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
