import 'package:url_launcher/url_launcher.dart';

Future<void> downloadAndInstallApk({
  required String apkUrl,
  required String version,
  required void Function(int received, int total) onProgress,
}) async {
  onProgress(1, 1);
  await launchUrl(Uri.parse(apkUrl), mode: LaunchMode.externalApplication);
}
