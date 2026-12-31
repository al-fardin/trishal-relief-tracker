import 'dart:io';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

const _channel = MethodChannel('bd.trishal.trishal_survey/updater');

Future<void> downloadAndInstallApk({
  required String apkUrl,
  required String version,
  required void Function(int received, int total) onProgress,
}) async {
  if (!Platform.isAndroid) {
    await launchUrl(Uri.parse(apkUrl), mode: LaunchMode.externalApplication);
    return;
  }

  final client = http.Client();
  try {
    final req = http.Request('GET', Uri.parse(apkUrl));
    req.headers['User-Agent'] = 'trishal-survey-app';
    final streamed = await client.send(req).timeout(const Duration(seconds: 30));

    if (streamed.statusCode != 200) {
      throw Exception('HTTP ${streamed.statusCode}');
    }

    final total = streamed.contentLength ?? 0;
    final dir = await getTemporaryDirectory();
    final safeVer = version.replaceAll(RegExp(r'[^0-9A-Za-z._-]'), '');
    final file = File('${dir.path}/trishal-survey-v$safeVer.apk');
    if (await file.exists()) {
      await file.delete();
    }

    final sink = file.openWrite();
    var received = 0;
    await for (final chunk in streamed.stream) {
      sink.add(chunk);
      received += chunk.length;
      onProgress(received, total);
    }
    await sink.flush();
    await sink.close();

    // Trigger Android native package installer via FileProvider MethodChannel
    await _channel.invokeMethod('installApk', {'path': file.path});
  } finally {
    client.close();
  }
}
