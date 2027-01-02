import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../api_service.dart';
import '../config.dart';
import '../i18n.dart';
import '../models.dart';
import '../routing_service.dart';
import '../theme.dart';
import '../widgets/hd_map.dart';

class AdminScreen extends StatefulWidget {
  final LangController lang;
  const AdminScreen({super.key, required this.lang});

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  final MapController _mapController = MapController();
  WebSocketChannel? _ws;
  StreamSubscription? _wsSub;
  StreamSubscription<Position>? _adminGpsSub;
  bool _wsConnected = false;

  int _tabIndex = 0; // 0:Map, 1:List, 2:Report, 3:Team/Areas, 4:Log
  bool _loading = true;
  String? _error;

  List<AreaModel> _areas = [];
  List<WorkerModel> _workers = [];
  List<WorkerModel> _pendingAdmins = [];
  List<BeneficiaryModel> _beneficiaries = [];
  List<SessionModel> _sessions = [];
  StatsModel _stats = StatsModel();
  Map<String, dynamic>? _publicReport;
  List<Map<String, dynamic>> _auditLogs = [];

  String _areaFilter = 'all';
  String _wardFilter = 'all';

  BeneficiaryModel? _selectedBeneficiary;
  SessionModel? _pathwaySession;
  List<LocationPointModel> _pathwayPoints = [];

  // Live Visit Navigation State
  BeneficiaryModel? _visitTarget;
  TravelMode _travelMode = TravelMode.driving;
  RouteResult? _visitRoute;
  bool _loadingRoute = false;
  LatLng? _adminPos;
  List<LatLng> _adminTrail = [];
  DateTime _lastRerouteAt = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    _loadAll();
    _connectRealtime();
  }

  @override
  void dispose() {
    _wsSub?.cancel();
    _ws?.sink.close();
    _adminGpsSub?.cancel();
    super.dispose();
  }

  void _connectRealtime() {
    try {
      _ws = ApiService.connectWebSocket();
      _wsSub = _ws!.stream.listen(
        (raw) {
          try {
            final ev = jsonDecode(raw.toString()) as Map<String, dynamic>;
            final type = ev['type']?.toString();
            if (type == 'CONNECTED') {
              if (mounted) setState(() => _wsConnected = true);
            } else if (type == 'WORKER_LOCATION' ||
                type == 'NEW_SUBMISSION' ||
                type == 'SUBMISSION_VERIFIED' ||
                type == 'SESSION_STARTED' ||
                type == 'ADMIN_REQUESTED' ||
                type == 'ADMIN_REQUEST_UPDATED' ||
                type == 'AREA_UPDATED') {
              _loadAll(silent: true);
            }
          } catch (_) {}
        },
        onDone: () {
          if (mounted) setState(() => _wsConnected = false);
        },
        onError: (_) {
          if (mounted) setState(() => _wsConnected = false);
        },
      );
    } catch (_) {}
  }

  Future<void> _loadAll({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final results = await Future.wait([
        ApiService.getAreas(),
        ApiService.getWorkers(),
        ApiService.getBeneficiaries(areaId: _areaFilter, wardNo: _wardFilter),
        ApiService.getSessions(),
        ApiService.getStats(),
        ApiService.getAdminRequests(),
      ]);

      final areas = results[0] as List<AreaModel>;
      final workers = results[1] as List<WorkerModel>;
      final bens = results[2] as List<BeneficiaryModel>;
      final sessions = results[3] as List<SessionModel>;
      final stats = results[4] as StatsModel;
      final adminReq = results[5] as ({List<WorkerModel> pending, List<WorkerModel> admins});

      if (!mounted) return;
      setState(() {
        _areas = areas;
        _workers = workers;
        _pendingAdmins = adminReq.pending;
        _beneficiaries = bens;
        _sessions = sessions;
        _stats = stats;
        _error = null;
        _loading = false;
      });

      if (_pathwaySession == null && sessions.isNotEmpty) {
        _loadPathway(sessions.first.id);
      }
      if (_tabIndex == 2) {
        final rep = await ApiService.getPublicReport(areaId: _areaFilter, wardNo: _wardFilter);
        if (mounted) setState(() => _publicReport = rep);
      }
      if (_tabIndex == 4) {
        final logs = await ApiService.getAuditLogs();
        if (mounted) setState(() => _auditLogs = logs);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
          _loading = false;
        });
      }
    }
  }

  Future<void> _loadPathway(String sessionId) async {
    try {
      final res = await ApiService.getSessionPathway(sessionId);
      if (!mounted) return;
      setState(() {
        _pathwaySession = res.session;
        _pathwayPoints = res.points;
      });
      if (res.points.isNotEmpty && _visitTarget == null) {
        final last = res.points.last;
        _mapController.move(LatLng(last.lat, last.lng), 17);
      }
    } catch (_) {}
  }

  // --- LIVE GOOGLE-MAPS-STYLE 'ভিজিট' (VISIT) NAVIGATION ---
  Future<void> _startVisitNavigation(BeneficiaryModel target) async {
    setState(() {
      _tabIndex = 0;
      _visitTarget = target;
      _selectedBeneficiary = target;
      _loadingRoute = true;
      _adminTrail = [];
    });

    // Try getting real current Admin GPS position; fallback cleanly to Trishal Upazila HQ (~700m away)
    LatLng origin = LatLng(target.lat - 0.0055, target.lng - 0.0045);
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.whileInUse || perm == LocationPermission.always) {
        final p = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
        ).timeout(const Duration(seconds: 6));
        origin = LatLng(p.latitude, p.longitude);
      }
    } catch (_) {}

    if (!mounted) return;
    setState(() {
      _adminPos = origin;
      _adminTrail = [origin];
    });

    await _recalculateRoute(origin, target, _travelMode, fitBounds: true);

    // Watch Admin's live GPS movement and progressively update covered pathway + remaining route
    _adminGpsSub?.cancel();
    try {
      _adminGpsSub = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 8),
      ).listen((p) {
        if (!mounted || _visitTarget == null) return;
        final next = LatLng(p.latitude, p.longitude);
        setState(() {
          _adminPos = next;
          _adminTrail = [..._adminTrail, next];
        });
        final now = DateTime.now();
        if (now.difference(_lastRerouteAt).inSeconds >= 5) {
          _recalculateRoute(next, _visitTarget!, _travelMode, fitBounds: false);
        }
      }, onError: (_) {});
    } catch (_) {}
  }

  Future<void> _recalculateRoute(
    LatLng origin,
    BeneficiaryModel target,
    TravelMode mode, {
    bool fitBounds = false,
  }) async {
    _lastRerouteAt = DateTime.now();
    if (mounted) setState(() => _loadingRoute = true);
    final res = await RoutingService.fetchNavigationRoute(
      origin,
      LatLng(target.lat, target.lng),
      mode,
    );
    if (!mounted) return;
    setState(() {
      _visitRoute = res;
      _loadingRoute = false;
    });
    if (fitBounds && res.points.isNotEmpty) {
      try {
        final bounds = LatLngBounds.fromPoints([...res.points, origin, LatLng(target.lat, target.lng)]);
        _mapController.fitCamera(CameraFit.bounds(bounds: bounds, padding: const EdgeInsets.fromLTRB(40, 60, 40, 150)));
      } catch (_) {
        _mapController.move(origin, 16);
      }
    }
  }

  void _changeTravelMode(TravelMode mode) {
    setState(() => _travelMode = mode);
    if (_visitTarget != null && _adminPos != null) {
      _recalculateRoute(_adminPos!, _visitTarget!, mode, fitBounds: true);
    }
  }

  void _simulateStepAlongRoute() {
    if (_visitRoute == null || _visitRoute!.points.length < 2 || _visitTarget == null) return;
    final pts = _visitRoute!.points;
    final stepIdx = (pts.length * 0.22).ceil().clamp(1, pts.length - 1);
    final nextPos = pts[stepIdx];
    final remaining = pts.sublist(stepIdx);
    final remDist = RoutingService.haversineMeters(nextPos, LatLng(_visitTarget!.lat, _visitTarget!.lng));
    final ratio = _visitRoute!.distanceMeters > 0 ? (remDist / _visitRoute!.distanceMeters).clamp(0.05, 1.0) : 0.5;

    setState(() {
      _adminPos = nextPos;
      _adminTrail = [..._adminTrail, ...pts.sublist(0, stepIdx + 1)];
      _visitRoute = RouteResult(
        points: remaining.length >= 2 ? remaining : [nextPos, LatLng(_visitTarget!.lat, _visitTarget!.lng)],
        distanceMeters: remDist,
        durationSeconds: _visitRoute!.durationSeconds * ratio,
        mode: _travelMode,
        source: _visitRoute!.source,
      );
    });
    _mapController.move(nextPos, _mapController.camera.zoom.clamp(16.0, 19.0));
  }

  void _stopVisitNavigation() {
    _adminGpsSub?.cancel();
    setState(() {
      _visitTarget = null;
      _visitRoute = null;
      _adminTrail = [];
    });
  }

  AreaModel? get _selectedFilterArea {
    if (_areaFilter == 'all') return null;
    for (final a in _areas) {
      if (a.id == _areaFilter) return a;
    }
    return null;
  }

  AreaModel? _findArea(String id) {
    for (final a in _areas) {
      if (a.id == id) return a;
    }
    return null;
  }

  /// Crisp Location Details Popup Modal when clicking any submitted form location pin
  void _openLocationPopup(BeneficiaryModel b) {
    setState(() => _selectedBeneficiary = b);
    if (_visitTarget == null) {
      _mapController.move(LatLng(b.lat, b.lng), 19);
    }
    if (b.sessionId != null && _pathwaySession?.id != b.sessionId) {
      _loadPathway(b.sessionId!);
    }

    final l = widget.lang;
    final noteCtrl = TextEditingController(text: b.adminNote);
    final areaName = l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn);

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.pureWhite,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.72,
        maxChildSize: 0.94,
        minChildSize: 0.42,
        builder: (_, scrollCtrl) => ListView(
          controller: scrollCtrl,
          padding: const EdgeInsets.fromLTRB(18, 10, 18, 24),
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(color: AppColors.lineStrong, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            Row(
              children: [
                const InkIconTile(
                  icon: Icons.location_on_rounded,
                  size: 42,
                  iconSize: 21,
                  bg: AppColors.ink,
                  fg: AppColors.sun,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(b.fullName, style: AppTheme.bn(17, weight: FontWeight.w700), overflow: TextOverflow.ellipsis),
                          ),
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                            decoration: BoxDecoration(
                              color: b.trustScore >= 80 ? AppColors.emeraldSoft : AppColors.dangerSoft,
                              borderRadius: BorderRadius.circular(99),
                            ),
                            child: Text(
                              '${b.trustScore}%',
                              style: AppTheme.geo(
                                11,
                                weight: FontWeight.w700,
                                color: b.trustScore >= 80 ? AppColors.emerald : AppColors.danger,
                              ),
                            ),
                          ),
                        ],
                      ),
                      Text(
                        '${b.fatherOrHusband} · $areaName, ${l.wardLabel(b.wardNo)}',
                        style: AppTheme.bn(12, color: AppColors.ash),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.pop(ctx),
                  icon: const Icon(Icons.close_rounded, size: 20, color: AppColors.ink),
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Primary 'ভিজিট' (Visit) + HD Rooftop Zoom Row
            Row(
              children: [
                Expanded(
                  flex: 3,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.ink,
                      foregroundColor: AppColors.pureWhite,
                      padding: const EdgeInsets.symmetric(vertical: 13),
                    ),
                    onPressed: () {
                      Navigator.pop(ctx);
                      _startVisitNavigation(b);
                    },
                    icon: const Icon(Icons.navigation_rounded, size: 17, color: AppColors.sun),
                    label: Text(l.t('ভিজিট (রুট দেখুন)', 'Visit (Navigate)'), style: AppTheme.bn(13, weight: FontWeight.w700, color: AppColors.pureWhite)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: OutlinedButton(
                    onPressed: () {
                      Navigator.pop(ctx);
                      _mapController.move(LatLng(b.lat, b.lng), 21);
                    },
                    child: Text(l.t('ছাদ জুম', 'HD Roof'), style: AppTheme.bn(12, weight: FontWeight.w600)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Full Submitted Form Details Card
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l.t('সাবমিটকৃত ফর্মের বিস্তারিত', 'Submitted Form Details'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  _detailRow(l.t('গ্রাম / পাড়া', 'Village'), '${b.paraVillage}${b.holdingNo.isNotEmpty ? ' · #${b.holdingNo}' : ''}'),
                  _detailRow(l.t('ধরন ও ঘর', 'Category / House'), '${b.category} · ${b.houseType}'),
                  _detailRow(l.t('সরকারি সহায়তা', 'Govt Aid'), l.aidLabel(b.govtAidStatus)),
                  if (b.govtAidDetail.isNotEmpty) _detailRow(l.t('সহায়তার বিবরণ', 'Aid Details'), b.govtAidDetail),
                  if (b.phone.isNotEmpty) _detailRow(l.t('মোবাইল', 'Phone'), b.phone),
                  if (b.nid.isNotEmpty) _detailRow('NID', b.nid),
                  _detailRow(l.t('তথ্য সংগ্রহকারী', 'Collector'), b.workerName),
                  _detailRow(l.t('প্রায়োরিটি স্কোর', 'Priority'), '${b.priorityScore} / 100 (${b.priorityTier.toUpperCase()})'),
                ],
              ),
            ),

            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(child: _metricBox(l.t('অবস্থান / ফর্ম', 'Dwell / Form'), '${b.dwellSeconds}s / ${b.formFillSeconds}s')),
                const SizedBox(width: 8),
                Expanded(child: _metricBox(l.t('পদক্ষেপ', 'Steps'), '${b.stepsSinceLastEntry}')),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: _metricBox(
                    l.t('নিজ বাসা হতে', 'From Home'),
                    l.formatDist(b.distanceFromWorkerHomeM),
                    alert: b.nearWorkerHome,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(child: _metricBox(l.t('ছবি ↔ সাবমিট', 'Photo ↔ Submit'), l.formatDist(b.photoSubmitDistanceM))),
              ],
            ),

            if (b.fraudFlags.isNotEmpty) ...[
              const SizedBox(height: 12),
              ...b.fraudFlags.map(
                (f) => Container(
                  margin: const EdgeInsets.only(bottom: 6),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: AppColors.dangerSoft,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(l.isBn ? f.titleBn : f.code, style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.danger)),
                      Text(f.detailBn, style: AppTheme.bn(11, color: AppColors.ink)),
                    ],
                  ),
                ),
              ),
            ],

            if (b.housePhotoPath != null && b.housePhotoPath!.isNotEmpty) ...[
              const SizedBox(height: 12),
              ClipRRect(
                borderRadius: BorderRadius.circular(18),
                child: Image.network(
                  b.housePhotoPath!.startsWith('http') ? b.housePhotoPath! : '${AppConfig.baseUrl}${b.housePhotoPath}',
                  fit: BoxFit.cover,
                  height: 180,
                  errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                ),
              ),
            ],

            const SizedBox(height: 14),
            TextField(
              controller: noteCtrl,
              decoration: InputDecoration(hintText: l.t('অ্যাডমিন নোট লিখুন...', 'Admin note...')),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(backgroundColor: AppColors.emerald),
                    onPressed: () async {
                      await ApiService.verifyBeneficiary(b.id, 'approved', noteCtrl.text);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(l.t('অনুমোদন', 'Approve'), style: const TextStyle(fontSize: 12)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(backgroundColor: AppColors.sun, foregroundColor: AppColors.ink),
                    onPressed: () async {
                      await ApiService.verifyBeneficiary(b.id, 'flagged', noteCtrl.text);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(l.t('ফ্ল্যাগ', 'Flag'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () async {
                      await ApiService.verifyBeneficiary(b.id, 'rejected', noteCtrl.text);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(l.t('বাতিল', 'Reject'), style: const TextStyle(fontSize: 12)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () async {
                      await ApiService.peerVerifyBeneficiary(b.id, !b.peerVerified, l.t('অ্যাডমিন ক্রস-চেক', 'Admin Cross-Check'));
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(
                      b.peerVerified ? l.t('ক্রস-চেক সম্পন্ন ✓', 'Cross-Checked ✓') : l.t('ক্রস-চেক মার্ক', 'Cross-Check'),
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: () async {
                    final url = Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}&travelmode=driving');
                    await launchUrl(url, mode: LaunchMode.externalApplication);
                  },
                  child: const Text('Google ↗', style: TextStyle(fontSize: 12)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _detailRow(String k, String v) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 108, child: Text(k, style: AppTheme.bn(11.5, color: AppColors.ash))),
          Expanded(child: Text(v, style: AppTheme.bn(12, weight: FontWeight.w600))),
        ],
      ),
    );
  }

  Widget _metricBox(String label, String value, {bool alert = false}) {
    return Container(
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(
        color: alert ? AppColors.dangerSoft : AppColors.surface,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppTheme.bn(10.5, color: AppColors.ash)),
          const SizedBox(height: 2),
          Text(
            value,
            style: AppTheme.geo(13, weight: FontWeight.w700, color: alert ? AppColors.danger : AppColors.ink),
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
      extendBody: true,
      body: Column(
        children: [
          // 4 Floating White KPI Cards (Reference Style)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
            child: Row(
              children: [
                _kpiCard(l.t('লাইভ', 'Live'), '${_stats.activeWorkers}', Icons.wifi_tethering_rounded, yellowAccent: _wsConnected),
                const SizedBox(width: 8),
                _kpiCard(l.t('তালিকা', 'Entries'), '${_stats.totalBeneficiaries}', Icons.people_alt_rounded),
                const SizedBox(width: 8),
                _kpiCard(l.t('জরুরি', 'Urgent'), '${_stats.criticalEligible}', Icons.bolt_rounded, yellowAccent: true),
                const SizedBox(width: 8),
                _kpiCard(l.t('ফ্ল্যাগ', 'Flag'), '${_stats.flagged}', Icons.flag_rounded),
              ],
            ),
          ),

          // Dynamic Union/Pourashava + Ward Pill Filters
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
            child: Row(
              children: [
                Expanded(
                  flex: 3,
                  child: _dropdownPill<String>(
                    value: _areaFilter,
                    items: [
                      DropdownMenuItem(value: 'all', child: Text(l.t('সকল এলাকা', 'All Areas'), overflow: TextOverflow.ellipsis)),
                      ..._areas.map(
                        (a) => DropdownMenuItem(
                          value: a.id,
                          child: Text('${l.areaName(a)} (${a.wards})', overflow: TextOverflow.ellipsis),
                        ),
                      ),
                    ],
                    onChanged: (v) {
                      if (v == null) return;
                      setState(() {
                        _areaFilter = v;
                        _wardFilter = 'all';
                      });
                      final found = _findArea(v);
                      if (found != null) _mapController.move(LatLng(found.centerLat, found.centerLng), 15);
                      _loadAll();
                    },
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  flex: 2,
                  child: _dropdownPill<String>(
                    value: _wardFilter,
                    items: _selectedFilterArea == null
                        ? [DropdownMenuItem(value: 'all', child: Text(l.t('ওয়ার্ড', 'Ward')))]
                        : [
                            DropdownMenuItem(
                              value: 'all',
                              child: Text(l.t('সব (${_selectedFilterArea!.wards})', 'All (${_selectedFilterArea!.wards})')),
                            ),
                            ...List.generate(
                              _selectedFilterArea!.wards,
                              (i) => DropdownMenuItem(value: '${i + 1}', child: Text(l.wardLabel(i + 1))),
                            ),
                          ],
                    onChanged: _selectedFilterArea == null
                        ? null
                        : (v) {
                            if (v == null) return;
                            setState(() => _wardFilter = v);
                            _loadAll();
                          },
                  ),
                ),
                const SizedBox(width: 8),
                InkWell(
                  onTap: () => _loadAll(),
                  borderRadius: BorderRadius.circular(14),
                  child: Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: AppColors.pureWhite,
                      borderRadius: BorderRadius.circular(14),
                      boxShadow: AppTheme.cardShadow,
                    ),
                    child: const Icon(Icons.refresh_rounded, size: 18, color: AppColors.ink),
                  ),
                ),
              ],
            ),
          ),

          if (_error != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: AppColors.dangerSoft, borderRadius: BorderRadius.circular(14)),
                child: Text(_error!, style: AppTheme.geo(11, color: AppColors.danger)),
              ),
            ),

          Expanded(
            child: _loading && _areas.isEmpty
                ? const Center(child: CircularProgressIndicator(color: AppColors.ink, strokeWidth: 2.2))
                : IndexedStack(
                    index: _tabIndex,
                    children: [
                      _buildMapTab(l),
                      _buildListTab(l),
                      _buildReportTab(l),
                      _buildWorkersAreasTab(l),
                      _buildAuditTab(l),
                    ],
                  ),
          ),
        ],
      ),

      // Signature Floating Dark Pill Bottom Navigation Bar (#1C1C2B) from Reference Image
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
            decoration: BoxDecoration(
              color: AppColors.ink,
              borderRadius: BorderRadius.circular(99),
              boxShadow: AppTheme.pillShadow,
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                _navPillItem(0, Icons.map_rounded, l.t('ম্যাপ', 'Map')),
                _navPillItem(1, Icons.list_alt_rounded, l.t('তালিকা', 'List')),
                _navPillItem(2, Icons.article_outlined, l.t('রিপোর্ট', 'Report')),
                _navPillItem(3, Icons.people_alt_outlined, l.t('কর্মী', 'Team'), badge: _pendingAdmins.length),
                _navPillItem(4, Icons.history_rounded, l.t('লগ', 'Log')),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _navPillItem(int idx, IconData icon, String label, {int badge = 0}) {
    final active = _tabIndex == idx;
    return InkWell(
      onTap: () {
        setState(() => _tabIndex = idx);
        if (idx == 2 || idx == 4) _loadAll(silent: true);
      },
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 170),
        padding: EdgeInsets.symmetric(horizontal: active ? 14 : 10, vertical: 8),
        decoration: BoxDecoration(
          color: active ? AppColors.inkSoft : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Stack(
              clipBehavior: Clip.none,
              children: [
                Icon(icon, size: 19, color: active ? AppColors.sun : AppColors.pureWhite.withValues(alpha: 0.7)),
                if (badge > 0)
                  Positioned(
                    right: -5,
                    top: -4,
                    child: Container(
                      width: 14,
                      height: 14,
                      alignment: Alignment.center,
                      decoration: const BoxDecoration(color: AppColors.sun, shape: BoxShape.circle),
                      child: Text('$badge', style: AppTheme.geo(8.5, weight: FontWeight.w700, color: AppColors.ink)),
                    ),
                  ),
              ],
            ),
            if (active) ...[
              const SizedBox(width: 6),
              Text(label, style: AppTheme.bn(11.5, weight: FontWeight.w700, color: AppColors.pureWhite)),
            ],
          ],
        ),
      ),
    );
  }

  Widget _kpiCard(String label, String val, IconData icon, {bool yellowAccent = false}) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
        decoration: BoxDecoration(
          color: AppColors.pureWhite,
          borderRadius: BorderRadius.circular(20),
          boxShadow: AppTheme.cardShadow,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    color: AppColors.ink,
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: Icon(icon, size: 14, color: yellowAccent ? AppColors.sun : AppColors.pureWhite),
                ),
                Text(val, style: AppTheme.geo(16, weight: FontWeight.w700)),
              ],
            ),
            const SizedBox(height: 6),
            Text(label, overflow: TextOverflow.ellipsis, style: AppTheme.bn(10.5, color: AppColors.ash)),
          ],
        ),
      ),
    );
  }

  Widget _dropdownPill<T>({
    required T value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?>? onChanged,
  }) {
    return Container(
      height: 40,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: AppColors.pureWhite,
        borderRadius: BorderRadius.circular(16),
        boxShadow: AppTheme.cardShadow,
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.pureWhite,
          style: AppTheme.bn(12),
          items: items,
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _buildMapTab(LangController l) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      children: [
        SizedBox(
          height: MediaQuery.of(context).size.height * 0.50,
          child: HdTrishalMap(
            lang: l,
            controller: _mapController,
            initialCenter: const LatLng(24.5778, 90.3948),
            pathway: _pathwayPoints.map((p) => LatLng(p.lat, p.lng)).toList(),
            beneficiaries: _beneficiaries,
            workers: _workers,
            selectedBeneficiary: _selectedBeneficiary,
            onSelectBeneficiary: _openLocationPopup,
            workerHome: (_pathwaySession?.homeLat != null && _pathwaySession?.homeLng != null)
                ? LatLng(_pathwaySession!.homeLat!, _pathwaySession!.homeLng!)
                : null,
            visitTarget: _visitTarget,
            travelMode: _travelMode,
            visitRoute: _visitRoute,
            loadingRoute: _loadingRoute,
            adminPos: _adminPos,
            adminTrail: _adminTrail,
            onChangeTravelMode: _changeTravelMode,
            onStopVisit: _stopVisitNavigation,
            onSimulateAdvance: _simulateStepAlongRoute,
          ),
        ),
        const SizedBox(height: 12),

        // Pathway Sessions Card
        SoftCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('পাথওয়ে সেশন', 'Pathway Sessions'), style: AppTheme.bn(13, weight: FontWeight.w700)),
                  Text('${_sessions.length}', style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.ash)),
                ],
              ),
              const SizedBox(height: 8),
              ..._sessions.take(5).map((s) {
                final selected = _pathwaySession?.id == s.id;
                return InkWell(
                  onTap: () => _loadPathway(s.id),
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: selected ? AppColors.ink : AppColors.surface,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                s.workerName,
                                style: AppTheme.bn(12.5, weight: FontWeight.w700, color: selected ? AppColors.pureWhite : AppColors.ink),
                              ),
                              Text(
                                '${l.areaName(_findArea(s.areaId), fallbackBn: s.areaNameBn, fallbackEn: s.areaNameEn)} · ${l.wardLabel(s.wardNo)}',
                                style: AppTheme.bn(10.5, color: selected ? AppColors.sun : AppColors.ash),
                              ),
                            ],
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: s.status == 'active' ? AppColors.sun : (selected ? AppColors.inkSoft : AppColors.pureWhite),
                            borderRadius: BorderRadius.circular(99),
                          ),
                          child: Text(
                            s.status == 'active' ? 'LIVE' : l.formatDist(s.totalDistanceM),
                            style: AppTheme.geo(
                              10.5,
                              weight: FontWeight.w700,
                              color: s.status == 'active' ? AppColors.ink : (selected ? AppColors.pureWhite : AppColors.ink),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              }),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // Quick Submissions List with Direct Visit Pill
        SoftCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('সাবমিটকৃত লোকেশন', 'Submitted Locations'), style: AppTheme.bn(13, weight: FontWeight.w700)),
                  Text('${_beneficiaries.length}', style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.ash)),
                ],
              ),
              const SizedBox(height: 8),
              ..._beneficiaries.map((b) => InkWell(
                    onTap: () => _openLocationPopup(b),
                    borderRadius: BorderRadius.circular(16),
                    child: Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.all(11),
                      decoration: BoxDecoration(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Row(
                        children: [
                          InkIconTile(
                            icon: Icons.location_on_rounded,
                            size: 36,
                            iconSize: 18,
                            bg: b.verificationStatus == 'flagged' ? AppColors.danger : AppColors.ink,
                            fg: b.verificationStatus == 'flagged' ? AppColors.pureWhite : AppColors.sun,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(b.fullName, style: AppTheme.bn(13, weight: FontWeight.w700)),
                                Text(
                                  '${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)} · ${l.wardLabel(b.wardNo)}',
                                  style: AppTheme.bn(10.5, color: AppColors.ash),
                                ),
                              ],
                            ),
                          ),
                          InkWell(
                            onTap: () => _startVisitNavigation(b),
                            borderRadius: BorderRadius.circular(99),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                              decoration: BoxDecoration(
                                color: AppColors.ink,
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.navigation_rounded, size: 12, color: AppColors.sun),
                                  const SizedBox(width: 4),
                                  Text(l.t('ভিজিট', 'Visit'), style: AppTheme.bn(11, weight: FontWeight.w700, color: AppColors.pureWhite)),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  )),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildListTab(LangController l) {
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      itemCount: _beneficiaries.length,
      itemBuilder: (_, idx) {
        final b = _beneficiaries[idx];
        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: InkWell(
            onTap: () => _openLocationPopup(b),
            borderRadius: BorderRadius.circular(22),
            child: SoftCard(
              padding: const EdgeInsets.all(14),
              radius: 22,
              child: Row(
                children: [
                  InkIconTile(
                    icon: Icons.person_pin_circle_rounded,
                    size: 40,
                    iconSize: 20,
                    bg: b.verificationStatus == 'flagged' ? AppColors.danger : AppColors.ink,
                    fg: AppColors.sun,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(b.fullName, style: AppTheme.bn(14, weight: FontWeight.w700)),
                        Text(
                          '${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)} · ${l.wardLabel(b.wardNo)} · ${l.aidLabel(b.govtAidStatus)}',
                          style: AppTheme.bn(11, color: AppColors.ash),
                        ),
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                        decoration: BoxDecoration(color: AppColors.sunSoft, borderRadius: BorderRadius.circular(99)),
                        child: Text('P${b.priorityScore}', style: AppTheme.geo(11, weight: FontWeight.w700)),
                      ),
                      const SizedBox(height: 3),
                      Text('${b.trustScore}%', style: AppTheme.geo(11, color: AppColors.ash)),
                    ],
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildReportTab(LangController l) {
    final summary = _publicReport?['summary'] as Map<String, dynamic>?;
    final entries = (_publicReport?['entries'] as List<dynamic>? ?? []);
    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      children: [
        SoftCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('PUBLIC REPORT', style: AppTheme.geo(10, weight: FontWeight.w700, color: AppColors.ash)),
              Text(l.t('ত্রিশাল — যোগ্য তালিকা', 'Trishal — Eligible List'), style: AppTheme.bn(17, weight: FontWeight.w700)),
              if (summary != null) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: _metricBox(l.t('যোগ্য', 'Eligible'), '${summary['total_eligible'] ?? 0}')),
                    const SizedBox(width: 8),
                    Expanded(child: _metricBox(l.t('জরুরি', 'Critical'), '${summary['critical_count'] ?? 0}')),
                    const SizedBox(width: 8),
                    Expanded(child: _metricBox(l.t('ট্রাস্ট', 'Trust'), '${summary['avg_trust_score'] ?? 0}%')),
                  ],
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        ...entries.asMap().entries.map((kv) {
          final e = Map<String, dynamic>.from(kv.value as Map);
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SoftCard(
              padding: const EdgeInsets.all(14),
              radius: 20,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${kv.key + 1}. ${e['full_name']}', style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                        Text(
                          '${e['area_name_bn']} · ${l.wardLabel((e['ward_no'] as num).toInt())} · ${e['phone_masked']}',
                          style: AppTheme.bn(11, color: AppColors.ash),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(99)),
                    child: Text('${e['priority_score']}', style: AppTheme.geo(12, weight: FontWeight.w700, color: AppColors.sun)),
                  ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }

  Widget _buildWorkersAreasTab(LangController l) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      children: [
        SoftCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('অ্যাডমিন পারমিশন অনুরোধ', 'Admin Permission Requests'), style: AppTheme.bn(14, weight: FontWeight.w700)),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                    decoration: BoxDecoration(color: AppColors.sun, borderRadius: BorderRadius.circular(99)),
                    child: Text('${_pendingAdmins.length}', style: AppTheme.geo(11, weight: FontWeight.w700)),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              if (_pendingAdmins.isEmpty)
                Text(l.t('কোনো অপেক্ষমাণ অনুরোধ নেই।', 'No pending admin requests.'), style: AppTheme.bn(12, color: AppColors.ash))
              else
                ..._pendingAdmins.map(
                  (req) => Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(color: AppColors.sunSoft, borderRadius: BorderRadius.circular(18)),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(req.name, style: AppTheme.bn(13, weight: FontWeight.w700)),
                              Text(req.phone, style: AppTheme.geo(11, color: AppColors.ash)),
                              if (req.requestNote.isNotEmpty) Text(req.requestNote, style: AppTheme.bn(11)),
                            ],
                          ),
                        ),
                        ElevatedButton(
                          style: ElevatedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8)),
                          onPressed: () async {
                            await ApiService.decideAdminRequest(req.id, 'approved');
                            _loadAll(silent: true);
                          },
                          child: Text(l.t('অনুমোদন', 'Approve'), style: const TextStyle(fontSize: 11)),
                        ),
                        const SizedBox(width: 6),
                        OutlinedButton(
                          style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8)),
                          onPressed: () async {
                            await ApiService.decideAdminRequest(req.id, 'rejected');
                            _loadAll(silent: true);
                          },
                          child: Text(l.t('বাতিল', 'Reject'), style: const TextStyle(fontSize: 11)),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        Text(l.t('ফিল্ড কর্মী', 'Field Workers'), style: AppTheme.bn(14, weight: FontWeight.w700)),
        const SizedBox(height: 8),
        ..._workers.map(
          (w) => Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SoftCard(
              padding: const EdgeInsets.all(13),
              radius: 20,
              child: Row(
                children: [
                  const InkIconTile(icon: Icons.person_outline_rounded, size: 36, iconSize: 18),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(w.name, style: AppTheme.bn(13, weight: FontWeight.w700)),
                        Text(
                          '${l.areaName(_findArea(w.assignedAreaId), fallbackBn: w.areaNameBn, fallbackEn: w.areaNameEn)} · ${l.wardLabel(w.assignedWardNo)} · ${w.phone}',
                          style: AppTheme.bn(11, color: AppColors.ash),
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(99)),
                    child: Text('${w.totalSubmissions}', style: AppTheme.geo(12, weight: FontWeight.w700)),
                  ),
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(l.t('ইউনিয়ন / পৌরসভা ওয়ার্ড সংখ্যা', 'Union / Pourashava Ward Count'), style: AppTheme.bn(14, weight: FontWeight.w700)),
        const SizedBox(height: 8),
        ..._areas.map(
          (a) => Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SoftCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              radius: 18,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(child: Text(l.areaName(a), style: AppTheme.bn(12.5, weight: FontWeight.w600))),
                  Row(
                    children: [
                      IconButton(
                        constraints: const BoxConstraints(minWidth: 30, minHeight: 30),
                        padding: EdgeInsets.zero,
                        onPressed: () async {
                          if (a.wards <= 1) return;
                          await ApiService.updateAreaWards(a.id, a.wards - 1);
                          _loadAll(silent: true);
                        },
                        icon: const Icon(Icons.remove_circle_outline_rounded, size: 20),
                      ),
                      Container(
                        width: 28,
                        alignment: Alignment.center,
                        child: Text('${a.wards}', style: AppTheme.geo(13, weight: FontWeight.w700)),
                      ),
                      IconButton(
                        constraints: const BoxConstraints(minWidth: 30, minHeight: 30),
                        padding: EdgeInsets.zero,
                        onPressed: () async {
                          if (a.wards >= 30) return;
                          await ApiService.updateAreaWards(a.id, a.wards + 1);
                          _loadAll(silent: true);
                        },
                        icon: const Icon(Icons.add_circle_outline_rounded, size: 20),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildAuditTab(LangController l) {
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      itemCount: _auditLogs.length,
      itemBuilder: (_, idx) {
        final log = _auditLogs[idx];
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: SoftCard(
            padding: const EdgeInsets.all(13),
            radius: 18,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(log['action']?.toString() ?? '', style: AppTheme.geo(10, weight: FontWeight.w700, color: AppColors.ash)),
                const SizedBox(height: 2),
                Text(log['summary_bn']?.toString() ?? '', style: AppTheme.bn(12.5)),
              ],
            ),
          ),
        );
      },
    );
  }
}
