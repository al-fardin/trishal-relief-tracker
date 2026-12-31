import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:latlong2/latlong.dart';
import 'package:sensors_plus/sensors_plus.dart';
import '../api_service.dart';
import '../i18n.dart';
import '../models.dart';
import '../theme.dart';

/// Normal User / Field Collector Screen
/// Strictly NO MAP shown — requests location on Start, measures walked distance & GPS silently
/// until Finish, and streams live movement directly to Admin Map!
class FieldScreen extends StatefulWidget {
  final LangController lang;
  final WorkerModel user;
  final SessionModel? initialSession;

  const FieldScreen({
    super.key,
    required this.lang,
    required this.user,
    this.initialSession,
  });

  @override
  State<FieldScreen> createState() => _FieldScreenState();
}

class _FieldScreenState extends State<FieldScreen> {
  final _nameCtrl = TextEditingController();
  final _fatherCtrl = TextEditingController();
  final _paraCtrl = TextEditingController();
  final _holdingCtrl = TextEditingController();
  final _benPhoneCtrl = TextEditingController();
  final _nidCtrl = TextEditingController();
  final _aidDetailCtrl = TextEditingController();

  List<AreaModel> _areas = [];
  SessionModel? _session;
  int _selectedWard = 1;

  bool _simMode = false;
  LatLng? _currentPos;
  double _accuracy = 10;
  double _walkedMeters = 0;
  int _shiftSeconds = 0;
  int _dwellSeconds = 0;
  int _steps = 0;
  int _entriesInShift = 0;
  bool _motionChecked = false;
  int _queueCount = 0;

  String _category = 'বিধবা';
  String _houseType = 'জীর্ণ কাঁচা ঘর';
  final String _earnerStatus = 'none';
  final String _landStatus = 'homestead_only';
  String _govtAidStatus = 'never';
  bool _declaration = true;

  String? _photoBase64;
  LatLng? _photoPos;
  String? _photoCapturedAt;
  DateTime? _formStartedAt;

  bool _submitting = false;
  String? _statusMsg;
  String? _finishSummary;

  StreamSubscription<Position>? _gpsSub;
  StreamSubscription<AccelerometerEvent>? _accelSub;
  Timer? _tickTimer;
  DateTime? _shiftStartedAt;
  LatLng? _dwellAnchor;
  DateTime? _dwellArrivedAt;
  DateTime _lastStepAt = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    _session = widget.initialSession;
    _selectedWard = widget.user.assignedWardNo;
    final lat = widget.user.lastLat ?? widget.user.areaCenterLat ?? 24.5778;
    final lng = widget.user.lastLng ?? widget.user.areaCenterLng ?? 90.3948;
    _currentPos = LatLng(lat, lng);
    _walkedMeters = widget.initialSession?.totalDistanceM ?? 0;
    _entriesInShift = widget.initialSession?.submissionsCount ?? 0;
    _bootstrap();
    if (_session != null) {
      _shiftStartedAt = DateTime.now();
      _startSensors();
    }
  }

  @override
  void dispose() {
    _gpsSub?.cancel();
    _accelSub?.cancel();
    _tickTimer?.cancel();
    super.dispose();
  }

  Future<void> _bootstrap() async {
    try {
      final areas = await ApiService.getAreas();
      final q = await ApiService.getQueueCount();
      if (!mounted) return;
      setState(() {
        _areas = areas;
        _queueCount = q;
      });
    } catch (_) {}
  }

  AreaModel? get _assignedArea {
    for (final a in _areas) {
      if (a.id == widget.user.assignedAreaId) return a;
    }
    return null;
  }

  String _fmtTime(int sec) {
    final h = sec ~/ 3600;
    final m = (sec % 3600) ~/ 60;
    final s = sec % 60;
    String p(int n) => n.toString().padLeft(2, '0');
    return h > 0 ? '${p(h)}:${p(m)}:${p(s)}' : '${p(m)}:${p(s)}';
  }

  Future<void> _startShift() async {
    setState(() {
      _finishSummary = null;
      _statusMsg = null;
    });
    LatLng pos = _currentPos ?? LatLng(widget.user.areaCenterLat ?? 24.5778, widget.user.areaCenterLng ?? 90.3948);

    if (!_simMode) {
      try {
        var perm = await Geolocator.checkPermission();
        if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
        if (perm == LocationPermission.whileInUse || perm == LocationPermission.always) {
          final p = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high));
          pos = LatLng(p.latitude, p.longitude);
          _accuracy = p.accuracy;
        }
      } catch (_) {}
    }

    final ses = await ApiService.startSession(
      workerId: widget.user.id,
      areaId: widget.user.assignedAreaId,
      wardNo: _selectedWard,
      lat: pos.latitude,
      lng: pos.longitude,
      accuracy: _accuracy,
      source: _simMode ? 'simulated' : 'gps',
    );

    setState(() {
      _session = ses;
      _currentPos = pos;
      _walkedMeters = 0;
      _shiftSeconds = 0;
      _dwellSeconds = 0;
      _steps = 0;
      _entriesInShift = 0;
      _shiftStartedAt = DateTime.now();
      _dwellAnchor = pos;
      _dwellArrivedAt = DateTime.now();
    });
    _startSensors();
  }

  void _startSensors() {
    _gpsSub?.cancel();
    _accelSub?.cancel();
    _tickTimer?.cancel();

    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {
        if (_shiftStartedAt != null) _shiftSeconds = DateTime.now().difference(_shiftStartedAt!).inSeconds;
        if (_dwellArrivedAt != null) _dwellSeconds = DateTime.now().difference(_dwellArrivedAt!).inSeconds;
      });
    });

    if (!_simMode) {
      _gpsSub = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 6),
      ).listen((p) {
        _recordPoint(LatLng(p.latitude, p.longitude), p.accuracy, 'gps');
      }, onError: (_) {});

      _accelSub = accelerometerEventStream().listen((ev) {
        _motionChecked = true;
        final mag = sqrt(ev.x * ev.x + ev.y * ev.y + ev.z * ev.z);
        final now = DateTime.now();
        if ((mag - 9.81).abs() > 2.2 && now.difference(_lastStepAt).inMilliseconds > 380) {
          _lastStepAt = now;
          if (mounted) setState(() => _steps++);
        }
      }, onError: (_) {});
    }
  }

  Future<void> _finishShift() async {
    if (_session == null) return;
    _gpsSub?.cancel();
    _accelSub?.cancel();
    _tickTimer?.cancel();
    await ApiService.endSession(_session!.id);
    final l = widget.lang;
    if (mounted) {
      setState(() {
        _finishSummary =
            '${l.t('সম্পন্ন', 'Completed')} · ${l.formatDist(_walkedMeters)} · ${_fmtTime(_shiftSeconds)} · $_entriesInShift ${l.t('এন্ট্রি', 'entries')}';
        _session = null;
        _shiftStartedAt = null;
      });
    }
  }

  Future<void> _recordPoint(LatLng next, double acc, String source) async {
    if (_session == null) return;
    double delta = 0;
    if (_currentPos != null) {
      delta = const Distance().as(LengthUnit.Meter, _currentPos!, next);
    }

    if (_dwellAnchor == null || const Distance().as(LengthUnit.Meter, _dwellAnchor!, next) > 25) {
      _dwellAnchor = next;
      _dwellArrivedAt = DateTime.now();
      _dwellSeconds = 0;
    }

    setState(() {
      _currentPos = next;
      _accuracy = acc;
      _walkedMeters += delta;
    });

    final pt = {
      'session_id': _session!.id,
      'worker_id': widget.user.id,
      'lat': next.latitude,
      'lng': next.longitude,
      'accuracy': acc,
      'speed': delta > 0 ? 1.2 : 0,
      'source': source,
      'recorded_at': DateTime.now().toUtc().toIso8601String(),
    };

    try {
      await ApiService.sendLocations([pt]);
    } catch (_) {
      await ApiService.enqueueLocation(pt);
      final q = await ApiService.getQueueCount();
      if (mounted) setState(() => _queueCount = q);
    }
  }

  Future<void> _simulateWalk40m() async {
    if (_session == null || _currentPos == null) return;
    setState(() => _simMode = true);
    var lat = _currentPos!.latitude;
    var lng = _currentPos!.longitude;
    for (var i = 0; i < 3; i++) {
      lat += 0.00012;
      lng += 0.00011;
      await _recordPoint(LatLng(lat, lng), 8, 'simulated');
    }
    setState(() {
      _motionChecked = true;
      _steps += 60;
      _dwellArrivedAt = DateTime.now().subtract(const Duration(seconds: 25));
      _dwellSeconds = 25;
      _formStartedAt = DateTime.now().subtract(const Duration(seconds: 20));
    });
  }

  Future<void> _captureHousePhoto() async {
    final picker = ImagePicker();
    final xfile = await picker.pickImage(source: ImageSource.camera, imageQuality: 70, maxWidth: 1024);
    if (xfile == null || _currentPos == null) return;
    final bytes = await xfile.readAsBytes();
    setState(() {
      _photoBase64 = 'data:image/jpeg;base64,${base64Encode(bytes)}';
      _photoPos = _currentPos;
      _photoCapturedAt = DateTime.now().toUtc().toIso8601String();
    });
  }

  Future<void> _submit() async {
    if (_session == null) {
      setState(() => _statusMsg = widget.lang.t('আগে "শুরু করুন" বাটনে চাপুন', 'Tap "Start" first'));
      return;
    }
    if (_currentPos == null) return;
    if (_nameCtrl.text.trim().isEmpty || _fatherCtrl.text.trim().isEmpty || _paraCtrl.text.trim().isEmpty) {
      setState(() => _statusMsg = widget.lang.t('নাম, পিতা/স্বামী ও পাড়া দিন', 'Enter name, father/husband & village'));
      return;
    }

    setState(() {
      _submitting = true;
      _statusMsg = null;
    });

    final fillSec = _formStartedAt != null ? max(1, DateTime.now().difference(_formStartedAt!).inSeconds) : 20;

    final payload = {
      'session_id': _session!.id,
      'worker_id': widget.user.id,
      'area_id': widget.user.assignedAreaId,
      'ward_no': _selectedWard,
      'full_name': _nameCtrl.text.trim(),
      'father_or_husband': _fatherCtrl.text.trim(),
      'para_village': _paraCtrl.text.trim(),
      'holding_no': _holdingCtrl.text.trim(),
      'phone': _benPhoneCtrl.text.trim(),
      'nid': _nidCtrl.text.trim(),
      'category': _category,
      'house_type': _houseType,
      'earner_status': _earnerStatus,
      'land_status': _landStatus,
      'govt_aid_status': _govtAidStatus,
      'govt_aid_detail': _aidDetailCtrl.text.trim(),
      'lat': _currentPos!.latitude,
      'lng': _currentPos!.longitude,
      'accuracy': _accuracy,
      'dwell_seconds': _dwellSeconds,
      'form_fill_seconds': fillSec,
      'steps_since_last_entry': _steps,
      'motion_checked': _motionChecked,
      'photo_lat': _photoPos?.latitude,
      'photo_lng': _photoPos?.longitude,
      'photo_captured_at': _photoCapturedAt,
      'collector_declaration': _declaration,
      'device_info': 'Flutter Mobile',
      'source': _simMode ? 'simulated' : 'gps',
      'house_photo_base64': _photoBase64,
    };

    try {
      final created = await ApiService.createBeneficiary(payload);
      setState(() {
        _entriesInShift++;
        _statusMsg = '${created.fullName} — ${widget.lang.t('সেভ হয়েছে', 'Saved')} (P${created.priorityScore})';
        _nameCtrl.clear();
        _fatherCtrl.clear();
        _holdingCtrl.clear();
        _benPhoneCtrl.clear();
        _nidCtrl.clear();
        _aidDetailCtrl.clear();
        _photoBase64 = null;
        _photoPos = null;
        _steps = 0;
        _formStartedAt = null;
      });
    } catch (_) {
      await ApiService.enqueueSubmission(payload);
      final q = await ApiService.getQueueCount();
      setState(() {
        _entriesInShift++;
        _queueCount = q;
        _statusMsg = widget.lang.t('অফলাইন কিউতে সেভ হয়েছে', 'Saved to offline queue');
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    final wardCount = _assignedArea?.wards ?? 9;
    final active = _session != null;

    return ListView(
      padding: const EdgeInsets.all(10),
      children: [
        // Worker Header + Ward Picker
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
          decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(widget.user.name, style: AppTheme.bn(14, weight: FontWeight.w700)),
                    Text(
                      l.areaName(_assignedArea, fallbackBn: widget.user.areaNameBn, fallbackEn: widget.user.areaNameEn),
                      style: AppTheme.bn(11, color: AppColors.signal),
                    ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<int>(
                    value: _selectedWard.clamp(1, wardCount),
                    isDense: true,
                    dropdownColor: AppColors.carbon,
                    style: AppTheme.bn(11, color: AppColors.white),
                    items: List.generate(wardCount, (i) => DropdownMenuItem(value: i + 1, child: Text(l.wardLabel(i + 1)))),
                    onChanged: (v) {
                      if (v != null) setState(() => _selectedWard = v);
                    },
                  ),
                ),
              ),
            ],
          ),
        ),

        if (_queueCount > 0) ...[
          const SizedBox(height: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(border: Border.all(color: AppColors.signal)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${l.t('কিউ', 'Queue')}: $_queueCount', style: AppTheme.bn(12, color: AppColors.signal)),
                ElevatedButton(
                  onPressed: () async {
                    await ApiService.flushOfflineQueues();
                    final q = await ApiService.getQueueCount();
                    if (mounted) setState(() => _queueCount = q);
                  },
                  child: Text(l.t('সিঙ্ক', 'Sync'), style: const TextStyle(fontSize: 11)),
                ),
              ],
            ),
          ),
        ],

        // MAP-FREE Silent GPS Tracking & Distance Card
        const SizedBox(height: 8),
        BracketCard(
          child: Column(
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Container(
                              width: 7,
                              height: 7,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: active ? AppColors.signal : AppColors.muted,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              active ? l.t('লোকেশন ট্র্যাকিং চালু', 'Tracking Active') : l.t('ফিল্ড কাজ বন্ধ', 'Shift Idle'),
                              style: AppTheme.bn(12, weight: FontWeight.w700),
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          active
                              ? '${l.t('GPS লক', 'GPS Lock')} · ±${_accuracy.round()}m'
                              : l.t('শুরু করলে দূরত্ব ও অবস্থান রেকর্ড হবে', 'Start to record distance & GPS'),
                          style: AppTheme.geo(10, color: AppColors.muted),
                        ),
                      ],
                    ),
                  ),
                  !active
                      ? ElevatedButton(onPressed: _startShift, child: Text(l.t('শুরু করুন', 'Start')))
                      : OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: AppColors.signal,
                            side: const BorderSide(color: AppColors.signal),
                          ),
                          onPressed: _finishShift,
                          child: Text(l.t('শেষ করুন', 'Finish')),
                        ),
                ],
              ),
              const SizedBox(height: 10),
              Container(
                decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(
                  children: [
                    Expanded(child: _miniStat(l.t('দূরত্ব', 'Distance'), l.formatDist(_walkedMeters), highlight: true)),
                    Expanded(child: _miniStat(l.t('সময়', 'Time'), _fmtTime(_shiftSeconds))),
                    Expanded(child: _miniStat(l.t('পদক্ষেপ', 'Steps'), '$_steps')),
                    Expanded(child: _miniStat(l.t('এন্ট্রি', 'Entries'), '$_entriesInShift')),
                  ],
                ),
              ),
              if (active) ...[
                const SizedBox(height: 8),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Row(
                      children: [
                        _pillBtn('GPS', !_simMode, () => setState(() => _simMode = false)),
                        _pillBtn(l.t('টেস্ট', 'Test'), _simMode, () => setState(() => _simMode = true)),
                      ],
                    ),
                    if (_simMode) OutlinedButton(onPressed: _simulateWalk40m, child: const Text('+40m', style: TextStyle(fontSize: 11))),
                  ],
                ),
              ],
            ],
          ),
        ),

        if (_finishSummary != null) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.graphite, border: Border.all(color: AppColors.borderStrong)),
            child: Text(_finishSummary!, style: AppTheme.bn(12, color: AppColors.signal)),
          ),
        ],

        if (_statusMsg != null) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: const Color(0xFF16110D), border: Border.all(color: AppColors.signal)),
            child: Text(_statusMsg!, style: AppTheme.bn(12, color: AppColors.white)),
          ),
        ],

        // Data Entry Form
        const SizedBox(height: 8),
        Opacity(
          opacity: active ? 1 : 0.5,
          child: IgnorePointer(
            ignoring: !active,
            child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(l.t('তথ্য এন্ট্রি', 'Data Entry'), style: AppTheme.bn(13, weight: FontWeight.w700)),
                      Text(active ? 'READY' : 'START FIRST', style: AppTheme.geo(10, color: AppColors.signal)),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _nameCtrl,
                    onTap: () => _formStartedAt ??= DateTime.now(),
                    decoration: InputDecoration(hintText: l.t('নাম *', 'Full Name *')),
                  ),
                  const SizedBox(height: 8),
                  TextField(controller: _fatherCtrl, decoration: InputDecoration(hintText: l.t('পিতা / স্বামী *', 'Father / Husband *'))),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: _paraCtrl, decoration: InputDecoration(hintText: l.t('গ্রাম / পাড়া *', 'Village *')))),
                      const SizedBox(width: 8),
                      Expanded(child: TextField(controller: _holdingCtrl, decoration: InputDecoration(hintText: l.t('বাড়ি নং', 'Holding')))),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: _benPhoneCtrl, decoration: InputDecoration(hintText: l.t('মোবাইল (ঐচ্ছিক)', 'Phone (Opt)')))),
                      const SizedBox(width: 8),
                      Expanded(child: TextField(controller: _nidCtrl, decoration: InputDecoration(hintText: l.t('NID (ঐচ্ছিক)', 'NID (Opt)')))),
                    ],
                  ),
                  const SizedBox(height: 8),
                  _formDropdown(
                    _category,
                    const ['বিধবা', 'বয়স্ক ও অসহায়', 'প্রতিবন্ধী', 'দিনমজুর', 'অতি দরিদ্র'],
                    (v) => setState(() => _category = v),
                  ),
                  const SizedBox(height: 8),
                  _formDropdown(
                    _houseType,
                    const ['ঝুপড়ি / ভাঙা ঘর', 'জীর্ণ কাঁচা ঘর', 'কাঁচা ঘর', 'আধাপাকা ঘর', 'পাকা ঘর'],
                    (v) => setState(() => _houseType = v),
                  ),
                  const SizedBox(height: 8),
                  Text(l.t('সরকারি সহায়তা', 'Government Aid'), style: AppTheme.bn(11, color: AppColors.signal)),
                  const SizedBox(height: 4),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                    child: DropdownButtonHideUnderline(
                      child: DropdownButton<String>(
                        value: _govtAidStatus,
                        isExpanded: true,
                        dropdownColor: AppColors.carbon,
                        items: [
                          DropdownMenuItem(value: 'never', child: Text(l.t('কখনো পাননি', 'Never received'))),
                          DropdownMenuItem(value: 'transferred', child: Text(l.t('আগে পেতেন · ট্রান্সফার/বাদ', 'Transferred / Dropped'))),
                          DropdownMenuItem(value: 'stopped', child: Text(l.t('আগে পেতেন · বন্ধ', 'Stopped'))),
                          DropdownMenuItem(value: 'receiving', child: Text(l.t('বর্তমানে পাচ্ছেন', 'Receiving'))),
                        ],
                        onChanged: (v) {
                          if (v != null) setState(() => _govtAidStatus = v);
                        },
                      ),
                    ),
                  ),
                  if (_govtAidStatus != 'never') ...[
                    const SizedBox(height: 8),
                    TextField(controller: _aidDetailCtrl, decoration: InputDecoration(hintText: l.t('বিবরণ', 'Details'))),
                  ],
                  const SizedBox(height: 10),
                  OutlinedButton.icon(
                    onPressed: _captureHousePhoto,
                    icon: const Icon(Icons.camera_alt_outlined, size: 16, color: AppColors.signal),
                    label: Text(_photoBase64 != null ? l.t('ছবি যুক্ত হয়েছে ✓', 'Photo Captured ✓') : l.t('লাইভ ক্যামেরা ছবি', 'Live Camera Photo')),
                  ),
                  CheckboxListTile(
                    value: _declaration,
                    onChanged: (v) => setState(() => _declaration = v ?? true),
                    activeColor: AppColors.signal,
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(l.t('সরেজমিনে উপস্থিত ও নিরপেক্ষ', 'Visited on-site & impartial'), style: AppTheme.bn(11)),
                  ),
                  const SizedBox(height: 6),
                  ElevatedButton.icon(
                    onPressed: _submitting ? null : _submit,
                    icon: const Icon(Icons.arrow_forward, size: 16),
                    iconAlignment: IconAlignment.end,
                    label: Text(_submitting ? l.t('সেভ হচ্ছে...', 'Saving...') : l.t('সাবমিট', 'Submit')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _miniStat(String label, String val, {bool highlight = false}) {
    return Column(
      children: [
        Text(label, style: AppTheme.bn(10, color: AppColors.muted)),
        Text(val, style: AppTheme.geo(12, weight: FontWeight.w700, color: highlight ? AppColors.signal : AppColors.white)),
      ],
    );
  }

  Widget _pillBtn(String label, bool active, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: active ? AppColors.pureWhite : Colors.transparent,
          border: Border.all(color: AppColors.hairline),
        ),
        child: Text(label, style: TextStyle(fontSize: 11, color: active ? AppColors.obsidian : AppColors.muted)),
      ),
    );
  }

  Widget _formDropdown(String value, List<String> options, ValueChanged<String> onChanged) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.carbon,
          items: options.map((e) => DropdownMenuItem(value: e, child: Text(e))).toList(),
          onChanged: (v) {
            if (v != null) onChanged(v);
          },
        ),
      ),
    );
  }
}
