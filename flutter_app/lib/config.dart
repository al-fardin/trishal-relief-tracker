import 'package:shared_preferences/shared_preferences.dart';

class AppConfig {
  static const String _prefKey = 'trishal_api_base_url';

  // Override at build time with:
  // flutter build apk --dart-define=API_BASE_URL=https://trishal-relief-tracker.onrender.com
  static const String defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://trishal-relief-tracker.onrender.com',
  );

  static String _baseUrl = defaultBaseUrl;

  static String get baseUrl => _baseUrl;

  static String get wsUrl {
    final clean = _baseUrl.replaceAll(RegExp(r'/+$'), '');
    if (clean.startsWith('https://')) {
      return '${clean.replaceFirst('https://', 'wss://')}/ws';
    }
    return '${clean.replaceFirst('http://', 'ws://')}/ws';
  }

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_prefKey);
    if (saved != null && saved.trim().isNotEmpty) {
      _baseUrl = saved.trim().replaceAll(RegExp(r'/+$'), '');
    }
  }

  static Future<void> setBaseUrl(String url) async {
    final clean = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isEmpty) return;
    _baseUrl = clean;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefKey, clean);
  }
}
