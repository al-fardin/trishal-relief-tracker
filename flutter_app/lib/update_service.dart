import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'config.dart';
import 'update_installer_stub.dart' if (dart.library.io) 'update_installer_io.dart' as installer;

class AppUpdateInfo {
  final String currentVersion;
  final String latestVersion;
  final String apkUrl;
  final String releaseNotes;
  final int apkSizeBytes;
  final bool hasUpdate;

  AppUpdateInfo({
    required this.currentVersion,
    required this.latestVersion,
    required this.apkUrl,
    required this.releaseNotes,
    required this.apkSizeBytes,
    required this.hasUpdate,
  });
}

class UpdateService {
  static const String _fallbackRepo = 'al-fardin/trishal-relief-tracker';

  static bool isNewerVersion(String latest, String current) {
    List<int> parse(String v) => v
        .replaceFirst(RegExp(r'^v', caseSensitive: false), '')
        .split('+')
        .first
        .split('.')
        .map((e) => int.tryParse(e) ?? 0)
        .toList();

    final a = parse(latest);
    final b = parse(current);
    final len = a.length > b.length ? a.length : b.length;
    for (var i = 0; i < len; i++) {
      final av = i < a.length ? a[i] : 0;
      final bv = i < b.length ? b[i] : 0;
      if (av > bv) return true;
      if (av < bv) return false;
    }
    return false;
  }

  static Future<String> getCurrentVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (info.version.isNotEmpty) return info.version;
    } catch (_) {}
    return '1.4.0';
  }

  /// Checks Render `/api/app-version` first, with direct GitHub Releases API fallback
  static Future<AppUpdateInfo?> checkForUpdate() async {
    final current = await getCurrentVersion();

    // 1. Primary: Render backend `/api/app-version`
    try {
      final res = await http
          .get(Uri.parse('${AppConfig.baseUrl}/api/app-version'))
          .timeout(const Duration(seconds: 12));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final latest = data['latest_version']?.toString() ?? current;
        final apkUrl = data['apk_url']?.toString() ?? '';
        if (apkUrl.isNotEmpty) {
          return AppUpdateInfo(
            currentVersion: current,
            latestVersion: latest,
            apkUrl: apkUrl,
            releaseNotes: data['release_notes']?.toString() ?? '',
            apkSizeBytes: (data['apk_size_bytes'] as num?)?.toInt() ?? 0,
            hasUpdate: isNewerVersion(latest, current),
          );
        }
      }
    } catch (_) {}

    // 2. Fallback: Direct GitHub Releases latest API
    try {
      final gh = await http.get(
        Uri.parse('https://api.github.com/repos/$_fallbackRepo/releases/latest'),
        headers: {'Accept': 'application/vnd.github+json'},
      ).timeout(const Duration(seconds: 10));
      if (gh.statusCode == 200) {
        final rel = jsonDecode(gh.body) as Map<String, dynamic>;
        final latest = (rel['tag_name']?.toString() ?? current).replaceFirst(RegExp(r'^v', caseSensitive: false), '');
        final assets = (rel['assets'] as List<dynamic>? ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
        Map<String, dynamic>? picked;
        for (final a in assets) {
          if ((a['name']?.toString() ?? '').toLowerCase().contains('arm64') &&
              (a['name']?.toString() ?? '').toLowerCase().endsWith('.apk')) {
            picked = a;
            break;
          }
        }
        picked ??= assets.firstWhere(
          (a) => (a['name']?.toString() ?? '').toLowerCase().endsWith('.apk'),
          orElse: () => <String, dynamic>{},
        );
        final apkUrl = picked['browser_download_url']?.toString() ?? '';
        if (apkUrl.isNotEmpty) {
          return AppUpdateInfo(
            currentVersion: current,
            latestVersion: latest,
            apkUrl: apkUrl,
            releaseNotes: rel['body']?.toString() ?? '',
            apkSizeBytes: (picked['size'] as num?)?.toInt() ?? 0,
            hasUpdate: isNewerVersion(latest, current),
          );
        }
      }
    } catch (_) {}

    return null;
  }

  static Future<void> downloadAndInstall({
    required AppUpdateInfo info,
    required void Function(int received, int total) onProgress,
  }) {
    return installer.downloadAndInstallApk(
      apkUrl: info.apkUrl,
      version: info.latestVersion,
      onProgress: onProgress,
    );
  }
}
