import 'package:flutter/material.dart';
import 'api_service.dart';
import 'config.dart';
import 'i18n.dart';
import 'screens/admin_screen.dart';
import 'screens/field_screen.dart';
import 'theme.dart';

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
  String _mode = 'admin'; // admin | field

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
                  _navText('admin', l.t('অ্যাডমিন', 'Admin')),
                  const SizedBox(width: 12),
                  _navText('field', l.t('ফিল্ড', 'Field')),
                  const SizedBox(width: 10),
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
                ],
              ),
            ),
          ),
        ),
      ),
      body: _mode == 'admin' ? AdminScreen(lang: l) : FieldScreen(lang: l),
    );
  }

  Widget _navText(String id, String label) {
    final active = _mode == id;
    return GestureDetector(
      onTap: () => setState(() => _mode = id),
      child: Container(
        padding: const EdgeInsets.only(bottom: 2),
        decoration: BoxDecoration(
          border: active ? const Border(bottom: BorderSide(color: AppColors.signal, width: 1.5)) : null,
        ),
        child: Text(
          '${active ? '▸ ' : ''}$label',
          style: AppTheme.bn(12, color: active ? AppColors.white : AppColors.muted),
        ),
      ),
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
