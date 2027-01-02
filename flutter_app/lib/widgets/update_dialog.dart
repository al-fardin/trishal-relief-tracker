import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../i18n.dart';
import '../theme.dart';
import '../update_service.dart';

class UpdateDialog extends StatefulWidget {
  final LangController lang;
  final AppUpdateInfo info;

  const UpdateDialog({super.key, required this.lang, required this.info});

  @override
  State<UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<UpdateDialog> {
  bool _downloading = false;
  int _received = 0;
  int _total = 0;
  String? _error;

  double? get _progress {
    final t = _total > 0 ? _total : widget.info.apkSizeBytes;
    if (t <= 0) return null;
    return (_received / t).clamp(0.0, 1.0);
  }

  String _fmtMb(int bytes) => '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';

  Future<void> _startDownload() async {
    setState(() {
      _downloading = true;
      _received = 0;
      _total = widget.info.apkSizeBytes;
      _error = null;
    });
    try {
      await UpdateService.downloadAndInstall(
        info: widget.info,
        onProgress: (r, t) {
          if (!mounted) return;
          setState(() {
            _received = r;
            if (t > 0) _total = t;
          });
        },
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          _downloading = false;
          _error = e.toString().replaceFirst('Exception: ', '');
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    final pct = _progress != null ? '${(_progress! * 100).round()}%' : '';

    return Dialog(
      backgroundColor: AppColors.pureWhite,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const InkIconTile(
                  icon: Icons.system_update_rounded,
                  size: 40,
                  iconSize: 20,
                  bg: AppColors.ink,
                  fg: AppColors.sun,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('LIVE UPDATE', style: AppTheme.geo(10, weight: FontWeight.w700, color: AppColors.ash)),
                      Text(
                        l.t('নতুন আপডেট পাওয়া গেছে', 'New Update Available'),
                        style: AppTheme.bn(16, weight: FontWeight.w700),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: AppColors.sunSoft,
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: Text(
                    'v${widget.info.currentVersion} → v${widget.info.latestVersion}',
                    style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.ink),
                  ),
                ),
                if (widget.info.apkSizeBytes > 0) ...[
                  const SizedBox(width: 8),
                  Text('ARM64 · ${_fmtMb(widget.info.apkSizeBytes)}', style: AppTheme.geo(11, color: AppColors.ash)),
                ],
              ],
            ),
            if (widget.info.releaseNotes.trim().isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(
                constraints: const BoxConstraints(maxHeight: 110),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: SingleChildScrollView(
                  child: Text(widget.info.releaseNotes.trim(), style: AppTheme.bn(12, color: AppColors.ink)),
                ),
              ),
            ],
            if (_downloading) ...[
              const SizedBox(height: 14),
              ClipRRect(
                borderRadius: BorderRadius.circular(99),
                child: LinearProgressIndicator(
                  value: _progress,
                  backgroundColor: AppColors.mist,
                  color: AppColors.ink,
                  minHeight: 7,
                ),
              ),
              const SizedBox(height: 6),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('ডাউনলোড হচ্ছে...', 'Downloading...'), style: AppTheme.bn(11, color: AppColors.ash)),
                  Text(
                    '${_fmtMb(_received)}${_total > 0 ? ' / ${_fmtMb(_total)}' : ''} $pct',
                    style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.ink),
                  ),
                ],
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: AppTheme.bn(11, color: AppColors.danger)),
            ],
            const SizedBox(height: 16),
            Row(
              children: [
                if (!_downloading)
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () => Navigator.pop(context),
                      child: Text(l.t('পরে', 'Later')),
                    ),
                  ),
                if (!_downloading) const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: ElevatedButton(
                    onPressed: _downloading ? null : _startDownload,
                    child: Text(
                      _downloading ? l.t('অপেক্ষা করুন...', 'Downloading...') : l.t('আপডেট ইনস্টল', 'Download & Install'),
                    ),
                  ),
                ),
              ],
            ),
            if (!_downloading) ...[
              const SizedBox(height: 4),
              TextButton(
                onPressed: () => launchUrl(Uri.parse(widget.info.apkUrl), mode: LaunchMode.externalApplication),
                child: Text(
                  l.t('ব্রাউজার দিয়ে ডাউনলোড ↗', 'Download via Browser ↗'),
                  style: AppTheme.bn(11, color: AppColors.ash),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
