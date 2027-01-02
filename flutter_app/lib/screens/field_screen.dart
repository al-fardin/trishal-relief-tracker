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
/// until Finish, streams live movement directly to Admin Map, and includes Union/Pourashava + Dynamic Ward in the form!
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
  String _selectedAreaId = 'trishal-pourashava';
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
    _selectedAreaId = widget.initialSession?.areaId.isNotEmpty == true
        ? widget.initialSession!.areaId
        : widget.user.assignedAreaId;
    _selectedWard = widget.initialSession?.wardNo ?? widget.user.assignedWardNo;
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
    _nameCtrl.dispose();
    _fatherCtrl.dispose();
    _paraCtrl.dispose();
    _holdingCtrl.dispose();
    _benPhoneCtrl.dispose();
    _nidCtrl.dispose();
    _aidDetailCtrl.dispose();
    super.dispose();
  }

  Future<void> _bootstrap() async {
    try {
      final areas = await ApiService.getAreas();
      final q = await ApiService.getQueueCount();

      // Auto-restore active session if app was reopened while a shift was open
      SessionModel? restored;
      if (_session == null) {
        try {
          final sessions = await ApiService.getSessions(workerId: widget.user.id);
          for (final s in sessions) {
            if (s.status == 'active') {
              restored = s;
              break;
            }
          }
        } catch (_) {}
      }

      if (!mounted) return;
      setState(() {
        _areas = areas;
        _queueCount = q;
        if (restored != null) {
          _session = restored;
          if (restored.areaId.isNotEmpty) _selectedAreaId = restored.areaId;
          _selectedWard = restored.wardNo;
          _walkedMeters = restored.totalDistanceM;
          _entriesInShift = restored.submissionsCount;
          _shiftStartedAt = DateTime.now();
        }
      });
      if (restored != null) _startSensors();
    } catch (_) {}
  }

  AreaModel? get _selectedArea {
    for (final a in _areas) {
      if (a.id == _selectedAreaId) return a;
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
    final area = _selectedArea;
    LatLng pos = _currentPos ?? LatLng(area?.centerLat ?? widget.user.areaCenterLat ?? 24.5778, area?.centerLng ?? widget.user.areaCenterLng ?? 90.3948);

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

    try {
      final ses = await ApiService.startSession(
        workerId: widget.user.id,
        areaId: _selectedAreaId,
        wardNo: _selectedWard,
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: _accuracy,
        source: _simMode ? 'simulated' : 'gps',
      );

      if (!mounted) return;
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
    } catch (e) {
      if (mounted) setState(() => _statusMsg = e.toString().replaceFirst('Exception: ', ''));
    }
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
    try {
      await ApiService.endSession(_session!.id);
    } catch (_) {}
    final l = widget.lang;
    if (mounted) {
      setState(() {
        _finishSummary =
            '${l.t('কাজ সম্পন্ন', 'Completed')} · ${l.formatDist(_walkedMeters)} · ${_fmtTime(_shiftSeconds)} · $_entriesInShift ${l.t('এন্ট্রি', 'entries')}';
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
      setState(() => _statusMsg = widget.lang.t('নাম, পিতা/স্বামী ও গ্রাম/পাড়া দিন', 'Enter name, father/husband & village'));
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
      'area_id': _selectedAreaId,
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
        _statusMsg = '${created.fullName} — ${widget.lang.t('সফলভাবে সেভ হয়েছে ✓', 'Saved successfully ✓')} (P${created.priorityScore})';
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
    final wardCount = _selectedArea?.wards ?? 9;
    final active = _session != null;
    final safeWard = _selectedWard.clamp(1, wardCount);

    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 28),
      children: [
        if (_queueCount > 0) ...[
          SoftCard(
            backgroundColor: AppColors.sunSoft,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            radius: 18,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text('${l.t('অফলাইন কিউ', 'Offline Queue')}: $_queueCount', style: AppTheme.bn(12, weight: FontWeight.w700)),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8)),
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
          const SizedBox(height: 12),
        ],

        // MAP-FREE Silent GPS & Distance Tracking Card (Reference Floating White Card)
        SoftCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Row(
                children: [
                  InkIconTile(
                    icon: active ? Icons.gps_fixed_rounded : Icons.directions_walk_rounded,
                    size: 44,
                    iconSize: 21,
                    bg: AppColors.ink,
                    fg: active ? AppColors.sun : AppColors.pureWhite,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Container(
                              width: 8,
                              height: 8,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: active ? AppColors.emerald : AppColors.ash,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                active ? l.t('লাইভ ট্র্যাকিং চালু', 'Live Tracking On') : l.t('ফিল্ড কাজ শুরু করুন', 'Ready to Start'),
                                style: AppTheme.bn(14, weight: FontWeight.w700),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                        Text(
                          active
                              ? '${l.t('GPS সক্রিয়', 'GPS Active')} · ±${_accuracy.round()}m'
                              : l.t('শুরু দিলে হাঁটার দূরত্ব ও লোকেশন রেকর্ড হবে', 'Start records walked distance & GPS'),
                          style: AppTheme.bn(11, color: AppColors.ash),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  !active
                      ? ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.ink,
                            foregroundColor: AppColors.pureWhite,
                            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 11),
                          ),
                          onPressed: _startShift,
                          child: Text(l.t('শুরু করুন', 'Start')),
                        )
                      : ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.sun,
                            foregroundColor: AppColors.ink,
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
                          ),
                          onPressed: _finishShift,
                          child: Text(l.t('শেষ করুন', 'Finish'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                        ),
                ],
              ),
              const SizedBox(height: 14),
              Container(
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(18),
                ),
                padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 6),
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
                const SizedBox(height: 10),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        color: AppColors.mist,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Row(
                        children: [
                          _pillBtn('GPS', !_simMode, () => setState(() => _simMode = false)),
                          _pillBtn(l.t('টেস্ট', 'Test'), _simMode, () => setState(() => _simMode = true)),
                        ],
                      ),
                    ),
                    if (_simMode)
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7)),
                        onPressed: _simulateWalk40m,
                        child: const Text('+40m', style: TextStyle(fontSize: 11)),
                      ),
                  ],
                ),
              ],
            ],
          ),
        ),

        if (_finishSummary != null) ...[
          const SizedBox(height: 12),
          SoftCard(
            backgroundColor: AppColors.emeraldSoft,
            padding: const EdgeInsets.all(14),
            radius: 18,
            child: Text(_finishSummary!, style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.emerald)),
          ),
        ],

        if (_statusMsg != null) ...[
          const SizedBox(height: 12),
          SoftCard(
            backgroundColor: AppColors.sunSoft,
            padding: const EdgeInsets.all(14),
            radius: 18,
            child: Text(_statusMsg!, style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.ink)),
          ),
        ],

        // Data Entry Form with Union/Pourashava + Dynamic Ward inside
        const SizedBox(height: 14),
        Opacity(
          opacity: active ? 1 : 0.58,
          child: IgnorePointer(
            ignoring: !active,
            child: SoftCard(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Row(
                        children: [
                          const InkIconTile(
                            icon: Icons.assignment_outlined,
                            size: 36,
                            iconSize: 18,
                          ),
                          const SizedBox(width: 10),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(l.t('তথ্য এন্ট্রি ফর্ম', 'Data Entry Form'), style: AppTheme.bn(15, weight: FontWeight.w700)),
                              Text(l.t('সরেজমিনে বাড়ি গিয়ে তথ্য পূরণ করুন', 'Complete on-site at beneficiary home'), style: AppTheme.bn(11, color: AppColors.ash)),
                            ],
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: active ? AppColors.sun : AppColors.mist,
                          borderRadius: BorderRadius.circular(99),
                        ),
                        child: Text(
                          active ? l.t('সক্রিয়', 'READY') : l.t('শুরু করুন', 'IDLE'),
                          style: AppTheme.geo(10, weight: FontWeight.w700, color: AppColors.ink),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),

                  // Union / Pourashava & Dynamic Ward inside Data Entry Form
                  Text(l.t('ইউনিয়ন / পৌরসভা ও ওয়ার্ড *', 'Union / Pourashava & Ward *'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      Expanded(
                        flex: 3,
                        child: _styledDropdown<String>(
                          value: _areas.any((a) => a.id == _selectedAreaId) ? _selectedAreaId : (_areas.isNotEmpty ? _areas.first.id : null),
                          items: _areas
                              .map((a) => DropdownMenuItem(
                                    value: a.id,
                                    child: Text('${l.areaName(a)} (${a.wards})', overflow: TextOverflow.ellipsis),
                                  ))
                              .toList(),
                          onChanged: (v) {
                            if (v == null) return;
                            setState(() {
                              _selectedAreaId = v;
                              _selectedWard = 1;
                            });
                          },
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        flex: 2,
                        child: _styledDropdown<int>(
                          value: safeWard,
                          items: List.generate(wardCount, (i) => DropdownMenuItem(value: i + 1, child: Text(l.wardLabel(i + 1)))),
                          onChanged: (v) {
                            if (v != null) setState(() => _selectedWard = v);
                          },
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),

                  TextField(
                    controller: _nameCtrl,
                    onTap: () => _formStartedAt ??= DateTime.now(),
                    decoration: InputDecoration(hintText: l.t('উপকারভোগীর পূর্ণ নাম *', 'Full Name *')),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: _fatherCtrl, decoration: InputDecoration(hintText: l.t('পিতা / স্বামীর নাম *', 'Father / Husband *'))),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(child: TextField(controller: _paraCtrl, decoration: InputDecoration(hintText: l.t('গ্রাম / পাড়া *', 'Village *')))),
                      const SizedBox(width: 8),
                      Expanded(child: TextField(controller: _holdingCtrl, decoration: InputDecoration(hintText: l.t('বাড়ি / হোল্ডিং নং', 'Holding No')))),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _benPhoneCtrl,
                          keyboardType: TextInputType.phone,
                          decoration: InputDecoration(hintText: l.t('মোবাইল (ঐচ্ছিক)', 'Phone (Opt)')),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: _nidCtrl,
                          keyboardType: TextInputType.number,
                          decoration: InputDecoration(hintText: l.t('NID (ঐচ্ছিক)', 'NID (Opt)')),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  _formDropdown(
                    _category,
                    const ['বিধবা', 'বয়স্ক ও অসহায়', 'প্রতিবন্ধী', 'দিনমজুর', 'অতি দরিদ্র'],
                    (v) => setState(() => _category = v),
                  ),
                  const SizedBox(height: 10),
                  _formDropdown(
                    _houseType,
                    const ['ঝুপড়ি / ভাঙা ঘর', 'জীর্ণ কাঁচা ঘর', 'কাঁচা ঘর', 'আধাপাকা ঘর', 'পাকা ঘর'],
                    (v) => setState(() => _houseType = v),
                  ),
                  const SizedBox(height: 12),
                  Text(l.t('সরকারি সহায়তার অবস্থা', 'Government Aid Status'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  _styledDropdown<String>(
                    value: _govtAidStatus,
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
                  if (_govtAidStatus != 'never') ...[
                    const SizedBox(height: 10),
                    TextField(controller: _aidDetailCtrl, decoration: InputDecoration(hintText: l.t('সহায়তার বিবরণ', 'Aid details'))),
                  ],
                  const SizedBox(height: 12),
                  OutlinedButton.icon(
                    onPressed: _captureHousePhoto,
                    icon: Icon(
                      _photoBase64 != null ? Icons.check_circle_rounded : Icons.camera_alt_outlined,
                      size: 18,
                      color: _photoBase64 != null ? AppColors.emerald : AppColors.ink,
                    ),
                    label: Text(_photoBase64 != null ? l.t('ঘরের ছবি যুক্ত হয়েছে ✓', 'House Photo Captured ✓') : l.t('লাইভ ক্যামেরা ছবি তুলুন', 'Capture Live House Photo')),
                  ),
                  CheckboxListTile(
                    value: _declaration,
                    onChanged: (v) => setState(() => _declaration = v ?? true),
                    activeColor: AppColors.ink,
                    checkColor: AppColors.sun,
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(l.t('আমি সরেজমিনে উপস্থিত হয়ে নিরপেক্ষভাবে তথ্য নিয়েছি', 'Visited on-site & collected impartially'), style: AppTheme.bn(11.5)),
                  ),
                  const SizedBox(height: 8),
                  ElevatedButton.icon(
                    onPressed: _submitting ? null : _submit,
                    icon: const Icon(Icons.arrow_forward_rounded, size: 18),
                    iconAlignment: IconAlignment.end,
                    label: Text(_submitting ? l.t('সেভ হচ্ছে...', 'Saving...') : l.t('তথ্য সাবমিট করুন', 'Submit Entry')),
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
        Text(label, style: AppTheme.bn(10.5, color: AppColors.ash)),
        const SizedBox(height: 2),
        Text(
          val,
          style: AppTheme.geo(13, weight: FontWeight.w700, color: AppColors.ink),
        ),
        if (highlight)
          Container(
            margin: const EdgeInsets.only(top: 3),
            width: 18,
            height: 3,
            decoration: BoxDecoration(color: AppColors.sun, borderRadius: BorderRadius.circular(99)),
          ),
      ],
    );
  }

  Widget _pillBtn(String label, bool active, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
        decoration: BoxDecoration(
          color: active ? AppColors.ink : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(label, style: AppTheme.geo(10.5, weight: FontWeight.w600, color: active ? AppColors.pureWhite : AppColors.ash)),
      ),
    );
  }

  Widget _styledDropdown<T>({
    required T? value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?> onChanged,
  }) {
    return Container(
      height: 46,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.line),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.pureWhite,
          style: AppTheme.bn(12.5),
          items: items,
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _formDropdown(String value, List<String> options, ValueChanged<String> onChanged) {
    return _styledDropdown<String>(
      value: value,
      items: options.map((e) => DropdownMenuItem(value: e, child: Text(e))).toList(),
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    );
  }
}
