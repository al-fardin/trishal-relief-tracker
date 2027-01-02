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
  final AuthUserModel user;

  const AdminScreen({super.key, required this.lang, required this.user});

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  final MapController _mapController = MapController();
  WebSocketChannel? _ws;
  StreamSubscription? _wsSub;
  StreamSubscription<Position>? _adminGpsSub;
  bool _wsConnected = false;

  // Dynamic role-aware tabs:
  // super_admin: ['map', 'list', 'report', 'team', 'super', 'audit']
  // admin / sub_admin: ['map', 'list', 'report', 'team', 'audit']
  String _tab = 'map';
  bool _loading = true;
  String? _error;
  String? _toast;

  List<AreaModel> _areas = [];
  List<WorkerModel> _workers = [];
  List<BeneficiaryModel> _beneficiaries = [];
  List<SessionModel> _sessions = [];
  StatsModel _stats = StatsModel();
  Map<String, dynamic>? _publicReport;
  List<Map<String, dynamic>> _auditLogs = [];

  // Team & RBAC state
  WorkspaceSummaryModel? _workspaceInfo;
  List<EmailGrantModel> _subAdmins = [];
  List<EmailGrantModel> _workerGrants = [];
  List<ActiveResetModel> _wsResets = [];

  // Super Admin ONLY state
  List<WorkspaceSummaryModel> _allWorkspaces = [];
  List<EmailGrantModel> _adminGrants = [];
  List<ActiveResetModel> _superResets = [];
  String _activeWsId = 'ws-master';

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

  // Grant Form Controllers
  final _newAdminEmailCtrl = TextEditingController();
  final _newAdminWsCtrl = TextEditingController();
  final _newSubEmailCtrl = TextEditingController();
  final _newSubNoteCtrl = TextEditingController();
  final _newWorkerEmailCtrl = TextEditingController();
  String _newWorkerArea = 'trishal-pourashava';
  int _newWorkerWard = 1;

  bool get _isSuper => widget.user.isSuperAdmin;
  bool get _canManageSubAdmins => widget.user.canManageSubAdmins;

  @override
  void initState() {
    super.initState();
    _activeWsId = ApiService.workspaceOverride.isNotEmpty
        ? ApiService.workspaceOverride
        : (widget.user.workspaceId ?? 'ws-master');
    _loadAll();
    _connectRealtime();
  }

  @override
  void dispose() {
    _wsSub?.cancel();
    _ws?.sink.close();
    _adminGpsSub?.cancel();
    _newAdminEmailCtrl.dispose();
    _newAdminWsCtrl.dispose();
    _newSubEmailCtrl.dispose();
    _newSubNoteCtrl.dispose();
    _newWorkerEmailCtrl.dispose();
    super.dispose();
  }

  void _connectRealtime() {
    _wsSub?.cancel();
    _ws?.sink.close();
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
                type == 'SESSION_ENDED' ||
                type == 'WORKSPACE_UPDATED' ||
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

  void _showToast(String msg) {
    if (!mounted) return;
    setState(() => _toast = msg);
    Future.delayed(const Duration(seconds: 4), () {
      if (mounted && _toast == msg) setState(() => _toast = null);
    });
  }

  Future<void> _loadAll({bool silent = false}) async {
    if (!silent && mounted) setState(() => _loading = true);
    try {
      final futures = <Future<dynamic>>[
        ApiService.getAreas(),
        ApiService.getWorkers(),
        ApiService.getBeneficiaries(areaId: _areaFilter, wardNo: _wardFilter),
        ApiService.getSessions(),
        ApiService.getStats(),
        ApiService.getWorkspaceMembers(),
      ];
      if (_isSuper) futures.add(ApiService.getSuperOverview());

      final results = await Future.wait(futures);
      final areas = results[0] as List<AreaModel>;
      final workers = results[1] as List<WorkerModel>;
      final bens = results[2] as List<BeneficiaryModel>;
      final sessions = results[3] as List<SessionModel>;
      final stats = results[4] as StatsModel;
      final mem = results[5] as ({
        WorkspaceSummaryModel? workspace,
        bool canManageSubAdmins,
        List<EmailGrantModel> subAdmins,
        List<EmailGrantModel> workers,
        List<ActiveResetModel> activeResets,
      });

      if (!mounted) return;
      setState(() {
        _areas = areas;
        _workers = workers;
        _beneficiaries = bens;
        _sessions = sessions;
        _stats = stats;
        _workspaceInfo = mem.workspace;
        _subAdmins = mem.subAdmins;
        _workerGrants = mem.workers;
        _wsResets = mem.activeResets;
        if (_isSuper && results.length > 6) {
          final sup = results[6] as ({
            List<WorkspaceSummaryModel> workspaces,
            List<EmailGrantModel> adminGrants,
            List<ActiveResetModel> activeResets,
          });
          _allWorkspaces = sup.workspaces;
          _adminGrants = sup.adminGrants;
          _superResets = sup.activeResets;
        }
        _error = null;
        _loading = false;
      });

      if (_pathwaySession == null && sessions.isNotEmpty) {
        _loadPathway(sessions.first.id);
      }
      if (_tab == 'report') {
        final rep = await ApiService.getPublicReport(areaId: _areaFilter, wardNo: _wardFilter);
        if (mounted) setState(() => _publicReport = rep);
      }
      if (_tab == 'audit') {
        final logs = await ApiService.getAuditLogs();
        if (mounted) setState(() => _auditLogs = logs);
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString().replaceFirst('Exception: ', '');
          _loading = false;
        });
      }
    }
  }

  Future<void> _switchWorkspace(String wsId) async {
    await ApiService.setWorkspaceOverride(wsId);
    setState(() {
      _activeWsId = wsId;
      _selectedBeneficiary = null;
      _visitTarget = null;
      _pathwaySession = null;
      _pathwayPoints = [];
    });
    _connectRealtime();
    _loadAll();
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

  // --- LIVE GOOGLE-MAPS-STYLE VISIT NAVIGATION ---
  Future<void> _startVisitNavigation(BeneficiaryModel target) async {
    setState(() {
      _tab = 'map';
      _visitTarget = target;
      _selectedBeneficiary = target;
      _loadingRoute = true;
      _adminTrail = [];
    });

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
        if (DateTime.now().difference(_lastRerouteAt).inSeconds >= 5) {
          _recalculateRoute(next, _visitTarget!, _travelMode, fitBounds: false);
        }
      }, onError: (_) {});
    } catch (_) {}
  }

  Future<void> _recalculateRoute(LatLng origin, BeneficiaryModel target, TravelMode mode, {bool fitBounds = false}) async {
    _lastRerouteAt = DateTime.now();
    if (mounted) setState(() => _loadingRoute = true);
    final res = await RoutingService.fetchNavigationRoute(origin, LatLng(target.lat, target.lng), mode);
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

  AreaModel? get _selectedFilterArea => _areaFilter == 'all' ? null : _findArea(_areaFilter);

  AreaModel? _findArea(String id) {
    for (final a in _areas) {
      if (a.id == id) return a;
    }
    return null;
  }

  void _openLocationPopup(BeneficiaryModel b) {
    setState(() => _selectedBeneficiary = b);
    if (_visitTarget == null) _mapController.move(LatLng(b.lat, b.lng), 19);
    if (b.sessionId != null && _pathwaySession?.id != b.sessionId) _loadPathway(b.sessionId!);

    final l = widget.lang;
    final noteCtrl = TextEditingController(text: b.adminNote);
    final areaName = l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn);

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.pureWhite,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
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
                width: 36,
                height: 4,
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(color: AppColors.lineStrong, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            Row(
              children: [
                const InkIconTile(icon: Icons.location_on_rounded, size: 40, iconSize: 20, bg: AppColors.ink, fg: AppColors.sun),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(child: Text(b.fullName, style: AppTheme.bn(16.5, weight: FontWeight.w700), overflow: TextOverflow.ellipsis)),
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                            decoration: BoxDecoration(
                              color: b.trustScore >= 80 ? AppColors.emeraldSoft : AppColors.dangerSoft,
                              borderRadius: BorderRadius.circular(99),
                            ),
                            child: Text(
                              '${b.trustScore}%',
                              style: AppTheme.geo(11, weight: FontWeight.w700, color: b.trustScore >= 80 ? AppColors.emerald : AppColors.danger),
                            ),
                          ),
                        ],
                      ),
                      Text('${b.fatherOrHusband} · $areaName, ${l.wardLabel(b.wardNo)}', style: AppTheme.bn(12, color: AppColors.ash)),
                    ],
                  ),
                ),
                IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close_rounded, size: 20)),
              ],
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  flex: 3,
                  child: ElevatedButton.icon(
                    onPressed: () {
                      Navigator.pop(ctx);
                      _startVisitNavigation(b);
                    },
                    icon: const Icon(Icons.navigation_rounded, size: 17, color: AppColors.sun),
                    label: Text(l.t('ভিজিট (রাস্তা দেখুন)', 'Visit (Navigate)')),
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
                    child: Text(l.t('ছাদ জুম', 'HD Roof')),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(18)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l.t('সাবমিটকৃত ফর্মের তথ্য', 'Submitted Form Details'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  _detailRow(l.t('গ্রাম / পাড়া', 'Village'), '${b.paraVillage}${b.holdingNo.isNotEmpty ? ' · #${b.holdingNo}' : ''}'),
                  _detailRow(l.t('ধরন ও ঘর', 'Category / House'), '${b.category} · ${b.houseType}'),
                  _detailRow(l.t('সরকারি সহায়তা', 'Govt Aid'), l.aidLabel(b.govtAidStatus)),
                  if (b.phone.isNotEmpty) _detailRow(l.t('মোবাইল', 'Phone'), b.phone),
                  if (b.nid.isNotEmpty) _detailRow('NID', b.nid),
                  _detailRow(l.t('সংগ্রহকারী', 'Collector'), b.workerName),
                  _detailRow(l.t('প্রায়োরিটি', 'Priority'), '${b.priorityScore} / 100'),
                ],
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(child: _metricBox(l.t('অবস্থান / ফর্ম', 'Dwell / Form'), '${b.dwellSeconds}s / ${b.formFillSeconds}s')),
                const SizedBox(width: 8),
                Expanded(child: _metricBox(l.t('পদক্ষেপ', 'Steps'), '${b.stepsSinceLastEntry}')),
              ],
            ),
            if (b.fraudFlags.isNotEmpty) ...[
              const SizedBox(height: 10),
              ...b.fraudFlags.map((f) => Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(color: AppColors.dangerSoft, borderRadius: BorderRadius.circular(14)),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l.isBn ? f.titleBn : f.code, style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.danger)),
                        Text(f.detailBn, style: AppTheme.bn(11)),
                      ],
                    ),
                  )),
            ],
            if (b.housePhotoPath != null && b.housePhotoPath!.isNotEmpty) ...[
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Image.network(
                  b.housePhotoPath!.startsWith('http') ? b.housePhotoPath! : '${AppConfig.baseUrl}${b.housePhotoPath}',
                  fit: BoxFit.cover,
                  height: 170,
                  errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                ),
              ),
            ],
            const SizedBox(height: 12),
            TextField(controller: noteCtrl, decoration: InputDecoration(hintText: l.t('অ্যাডমিন নোট...', 'Admin note...'))),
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
                      await ApiService.peerVerifyBeneficiary(b.id, !b.peerVerified, widget.user.name);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(b.peerVerified ? l.t('ক্রস-চেক সম্পন্ন ✓', 'Cross-Checked ✓') : l.t('ক্রস-চেক মার্ক', 'Cross-Check')),
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  onPressed: () => launchUrl(
                    Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}&travelmode=driving'),
                    mode: LaunchMode.externalApplication,
                  ),
                  child: const Text('Google ↗'),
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
      padding: const EdgeInsets.symmetric(vertical: 2.5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 100, child: Text(k, style: AppTheme.bn(11.5, color: AppColors.ash))),
          Expanded(child: Text(v, style: AppTheme.bn(12, weight: FontWeight.w600))),
        ],
      ),
    );
  }

  Widget _metricBox(String label, String value) {
    return Container(
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(14)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppTheme.bn(10.5, color: AppColors.ash)),
          const SizedBox(height: 2),
          Text(value, style: AppTheme.geo(13, weight: FontWeight.w700)),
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
          // Super Admin Workspace Switcher (ONLY for fardintanvir286@gmail.com)
          if (_isSuper && _allWorkspaces.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
              child: SoftCard(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                radius: 16,
                child: Row(
                  children: [
                    const Icon(Icons.workspaces_outline, size: 16, color: AppColors.ash),
                    const SizedBox(width: 8),
                    Expanded(
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          value: _allWorkspaces.any((w) => w.id == _activeWsId) ? _activeWsId : _allWorkspaces.first.id,
                          isExpanded: true,
                          isDense: true,
                          dropdownColor: AppColors.pureWhite,
                          style: AppTheme.bn(12.5, weight: FontWeight.w600),
                          items: _allWorkspaces
                              .map((w) => DropdownMenuItem(value: w.id, child: Text('${w.name} (${w.beneficiariesCount})', overflow: TextOverflow.ellipsis)))
                              .toList(),
                          onChanged: (v) {
                            if (v != null) _switchWorkspace(v);
                          },
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),

          if (_toast != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(color: AppColors.emeraldSoft, borderRadius: BorderRadius.circular(14)),
                child: Text(_toast!, style: AppTheme.bn(12, weight: FontWeight.w600, color: AppColors.emerald)),
              ),
            ),

          // Refined 4-KPI Strip
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
            child: Row(
              children: [
                _kpiCard(l.t('সক্রিয়', 'Active'), '${_stats.activeWorkers}', liveDot: _wsConnected),
                const SizedBox(width: 8),
                _kpiCard(l.t('তালিকা', 'Records'), '${_stats.totalBeneficiaries}'),
                const SizedBox(width: 8),
                _kpiCard(l.t('জরুরি', 'Critical'), '${_stats.criticalEligible}'),
                const SizedBox(width: 8),
                _kpiCard(l.t('ফ্ল্যাগ', 'Flagged'), '${_stats.flagged}'),
              ],
            ),
          ),

          if (_tab == 'map' || _tab == 'list' || _tab == 'report')
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
              child: Row(
                children: [
                  Expanded(
                    flex: 3,
                    child: _dropdownPill<String>(
                      dark: true,
                      value: _areaFilter,
                      items: [
                        DropdownMenuItem(value: 'all', child: Text(l.t('সকল এলাকা', 'All Areas'), overflow: TextOverflow.ellipsis)),
                        ..._areas.map((a) => DropdownMenuItem(value: a.id, child: Text('${l.areaName(a)} (${a.wards})', overflow: TextOverflow.ellipsis))),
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
                              DropdownMenuItem(value: 'all', child: Text(l.t('সব (${_selectedFilterArea!.wards})', 'All'))),
                              ...List.generate(_selectedFilterArea!.wards, (i) => DropdownMenuItem(value: '${i + 1}', child: Text(l.wardLabel(i + 1)))),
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
                    borderRadius: BorderRadius.circular(99),
                    child: Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: AppColors.pureWhite,
                        shape: BoxShape.circle,
                        border: Border.all(color: AppColors.line),
                      ),
                      child: const Icon(Icons.refresh_rounded, size: 17, color: AppColors.ink),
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
                child: Text(_error!, style: AppTheme.bn(11.5, color: AppColors.danger)),
              ),
            ),

          Expanded(
            child: _loading && _areas.isEmpty
                ? const Center(child: CircularProgressIndicator(color: AppColors.ink, strokeWidth: 2))
                : switch (_tab) {
                    'map' => _buildMapTab(l),
                    'list' => _buildListTab(l),
                    'report' => _buildReportTab(l),
                    'team' => _buildTeamTab(l),
                    'super' when _isSuper => _buildSuperAdminTab(l),
                    'audit' => _buildAuditTab(l),
                    _ => _buildMapTab(l),
                  },
          ),
        ],
      ),

      // Floating Dark Pill Bottom Nav (Strictly role-scoped!)
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 6),
            decoration: BoxDecoration(
              color: AppColors.ink,
              borderRadius: BorderRadius.circular(99),
              boxShadow: AppTheme.pillShadow,
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                _navPill('map', Icons.map_rounded, l.t('ম্যাপ', 'Map')),
                _navPill('list', Icons.list_alt_rounded, l.t('তালিকা', 'List')),
                _navPill('report', Icons.article_outlined, l.t('রিপোর্ট', 'Report')),
                _navPill('team', Icons.people_outline_rounded, _canManageSubAdmins ? l.t('টিম', 'Team') : l.t('কর্মী', 'Team')),
                if (_isSuper) _navPill('super', Icons.shield_outlined, l.t('অ্যাডমিন', 'Admins')),
                _navPill('audit', Icons.history_rounded, l.t('লগ', 'Log')),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _navPill(String id, IconData icon, String label) {
    final active = _tab == id;
    return InkWell(
      onTap: () {
        setState(() => _tab = id);
        if (id == 'report' || id == 'audit') _loadAll(silent: true);
      },
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: EdgeInsets.symmetric(horizontal: active ? 12 : 9, vertical: 7.5),
        decoration: BoxDecoration(
          color: active ? AppColors.inkSoft : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 18, color: active ? AppColors.sun : AppColors.pureWhite.withValues(alpha: 0.65)),
            if (active) ...[
              const SizedBox(width: 5),
              Text(label, style: AppTheme.bn(11, weight: FontWeight.w700, color: AppColors.pureWhite)),
            ],
          ],
        ),
      ),
    );
  }

  Widget _kpiCard(String label, String val, {bool liveDot = false}) {
    return Expanded(
      child: SoftCard(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
        radius: 18,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Flexible(child: Text(label, overflow: TextOverflow.ellipsis, style: AppTheme.bn(10.5, color: AppColors.ash))),
                if (liveDot)
                  Container(width: 7, height: 7, decoration: const BoxDecoration(color: AppColors.emerald, shape: BoxShape.circle)),
              ],
            ),
            const SizedBox(height: 3),
            Text(val, style: AppTheme.geo(18, weight: FontWeight.w700)),
          ],
        ),
      ),
    );
  }

  Widget _dropdownPill<T>({
    required T value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?>? onChanged,
    bool dark = false,
  }) {
    return Container(
      height: 38,
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(
        color: dark ? AppColors.ink : AppColors.pureWhite,
        borderRadius: BorderRadius.circular(99),
        border: dark ? null : Border.all(color: AppColors.line),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          dropdownColor: dark ? AppColors.ink : AppColors.pureWhite,
          iconEnabledColor: dark ? AppColors.pureWhite : AppColors.ink,
          style: AppTheme.bn(12, weight: FontWeight.w600, color: dark ? AppColors.pureWhite : AppColors.ink),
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
          height: MediaQuery.of(context).size.height * 0.48,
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
        if (_sessions.isNotEmpty) ...[
          SoftCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(l.t('ফিল্ড পাথওয়ে', 'Field Pathways'), style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                    Text('${_sessions.length}', style: AppTheme.geo(11.5, color: AppColors.ash)),
                  ],
                ),
                const SizedBox(height: 8),
                ..._sessions.take(4).map((s) {
                  final selected = _pathwaySession?.id == s.id;
                  return InkWell(
                    onTap: () => _loadPathway(s.id),
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: BoxDecoration(
                        color: selected ? AppColors.ink : AppColors.surface,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(s.workerName, style: AppTheme.bn(12.5, weight: FontWeight.w700, color: selected ? AppColors.pureWhite : AppColors.ink)),
                                Text('${s.areaNameBn} · ${l.wardLabel(s.wardNo)}', style: AppTheme.bn(10.5, color: selected ? AppColors.sun : AppColors.ash)),
                              ],
                            ),
                          ),
                          Text(
                            s.status == 'active' ? 'LIVE' : l.formatDist(s.totalDistanceM),
                            style: AppTheme.geo(11, weight: FontWeight.w700, color: s.status == 'active' ? AppColors.sun : (selected ? AppColors.pureWhite : AppColors.ink)),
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
        ],
        SoftCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('সাবমিটকৃত লোকেশন', 'Submitted Locations'), style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                  Text('${_beneficiaries.length}', style: AppTheme.geo(11.5, color: AppColors.ash)),
                ],
              ),
              const SizedBox(height: 8),
              if (_beneficiaries.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Text(l.t('এই ওয়ার্কস্পেসে এখনো কোনো তথ্য নেই।', 'No submissions in this workspace yet.'), style: AppTheme.bn(12, color: AppColors.ash)),
                )
              else
                ..._beneficiaries.take(10).map((b) => InkWell(
                      onTap: () => _openLocationPopup(b),
                      borderRadius: BorderRadius.circular(14),
                      child: Container(
                        margin: const EdgeInsets.only(bottom: 7),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(14)),
                        child: Row(
                          children: [
                            const InkIconTile(icon: Icons.location_on_rounded, size: 34, iconSize: 17, bg: AppColors.ink, fg: AppColors.sun),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(b.fullName, style: AppTheme.bn(13, weight: FontWeight.w700)),
                                  Text('${b.paraVillage} · ${l.wardLabel(b.wardNo)}', style: AppTheme.bn(11, color: AppColors.ash)),
                                ],
                              ),
                            ),
                            InkWell(
                              onTap: () => _startVisitNavigation(b),
                              borderRadius: BorderRadius.circular(99),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(99)),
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
    if (_beneficiaries.isEmpty) {
      return Center(child: Text(l.t('কোনো রেকর্ড পাওয়া যায়নি।', 'No records found.'), style: AppTheme.bn(13, color: AppColors.ash)));
    }
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      itemCount: _beneficiaries.length,
      itemBuilder: (_, idx) {
        final b = _beneficiaries[idx];
        return Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: InkWell(
            onTap: () => _openLocationPopup(b),
            borderRadius: BorderRadius.circular(18),
            child: SoftCard(
              padding: const EdgeInsets.all(13),
              radius: 18,
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(b.fullName, style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                        Text(
                          '${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)} · ${l.wardLabel(b.wardNo)} · ${b.category}',
                          style: AppTheme.bn(11, color: AppColors.ash),
                        ),
                      ],
                    ),
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text('P${b.priorityScore}', style: AppTheme.geo(13, weight: FontWeight.w700)),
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
              Text(l.t('স্বচ্ছ প্রতিবেদন', 'TRANSPARENCY REPORT'), style: AppTheme.geo(10, weight: FontWeight.w700, color: AppColors.ash)),
              Text(_workspaceInfo?.name ?? l.t('ত্রিশাল যোগ্য তালিকা', 'Eligible List'), style: AppTheme.bn(17, weight: FontWeight.w700)),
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
        const SizedBox(height: 10),
        ...entries.asMap().entries.map((kv) {
          final e = Map<String, dynamic>.from(kv.value as Map);
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SoftCard(
              padding: const EdgeInsets.all(13),
              radius: 18,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${kv.key + 1}. ${e['full_name']}', style: AppTheme.bn(13, weight: FontWeight.w700)),
                        Text('${e['area_name_bn']} · ${l.wardLabel((e['ward_no'] as num).toInt())} · ${e['phone_masked']}', style: AppTheme.bn(11, color: AppColors.ash)),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(99)),
                    child: Text('P${e['priority_score']}', style: AppTheme.geo(11.5, weight: FontWeight.w700, color: AppColors.sun)),
                  ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }

  // Strictly scoped Team tab: Sub-Admin management ONLY shown to Admin & Super Admin!
  Widget _buildTeamTab(LangController l) {
    final areaObj = _findArea(_newWorkerArea);
    final wardCount = areaObj?.wards ?? 9;

    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      children: [
        if (_canManageSubAdmins) ...[
          SoftCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(l.t('সাব-অ্যাডমিন এক্সেস', 'Sub-Admin Access'), style: AppTheme.bn(14.5, weight: FontWeight.w700)),
                Text(l.t('আপনার ওয়ার্কস্পেস পরিচালনার জন্য বিশ্বস্ত ইমেইল যুক্ত করুন', 'Share this workspace with trusted co-managers'), style: AppTheme.bn(11.5, color: AppColors.ash)),
                const SizedBox(height: 10),
                TextField(controller: _newSubEmailCtrl, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(hintText: 'subadmin@example.com')),
                const SizedBox(height: 8),
                TextField(controller: _newSubNoteCtrl, decoration: InputDecoration(hintText: l.t('নোট (ঐচ্ছিক)', 'Note (optional)'))),
                const SizedBox(height: 10),
                ElevatedButton.icon(
                  onPressed: () async {
                    if (_newSubEmailCtrl.text.trim().isEmpty) return;
                    try {
                      await ApiService.grantWorkspaceMember(email: _newSubEmailCtrl.text.trim(), role: 'sub_admin', note: _newSubNoteCtrl.text.trim());
                      _newSubEmailCtrl.clear();
                      _newSubNoteCtrl.clear();
                      _showToast(l.t('সাব-অ্যাডমিন এক্সেস দেওয়া হয়েছে।', 'Sub-Admin granted.'));
                      _loadAll(silent: true);
                    } catch (e) {
                      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
                    }
                  },
                  icon: const Icon(Icons.add_rounded, size: 17),
                  label: Text(l.t('সাব-অ্যাডমিন যুক্ত করুন', 'Grant Sub-Admin')),
                ),
                if (_subAdmins.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  ..._subAdmins.map((sa) => _grantTile(
                        title: sa.accountName ?? sa.email,
                        subtitle: sa.email,
                        active: sa.userId != null,
                        l: l,
                        onRevoke: () async {
                          await ApiService.revokeWorkspaceMember(sa.id);
                          _loadAll(silent: true);
                        },
                      )),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        // Field Worker Access (Visible to Admin, Sub-Admin, Super Admin)
        SoftCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(l.t('ফিল্ড কর্মী এক্সেস', 'Field Worker Access'), style: AppTheme.bn(14.5, weight: FontWeight.w700)),
              Text(l.t('কর্মীর ইমেইল যুক্ত করলে সে শুধু তথ্য এন্ট্রি ও ট্র্যাকিং দেখতে পাবে', 'Workers only see data entry & GPS tracking'), style: AppTheme.bn(11.5, color: AppColors.ash)),
              const SizedBox(height: 10),
              TextField(controller: _newWorkerEmailCtrl, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(hintText: 'worker@example.com')),
              const SizedBox(height: 8),
              if (_areas.isNotEmpty)
                Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: _dropdownPill<String>(
                        value: _areas.any((a) => a.id == _newWorkerArea) ? _newWorkerArea : _areas.first.id,
                        items: _areas.map((a) => DropdownMenuItem(value: a.id, child: Text(l.areaName(a), overflow: TextOverflow.ellipsis))).toList(),
                        onChanged: (v) {
                          if (v != null) setState(() { _newWorkerArea = v; _newWorkerWard = 1; });
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      flex: 2,
                      child: _dropdownPill<int>(
                        value: _newWorkerWard.clamp(1, wardCount),
                        items: List.generate(wardCount, (i) => DropdownMenuItem(value: i + 1, child: Text(l.wardLabel(i + 1)))),
                        onChanged: (v) {
                          if (v != null) setState(() => _newWorkerWard = v);
                        },
                      ),
                    ),
                  ],
                ),
              const SizedBox(height: 10),
              ElevatedButton.icon(
                onPressed: () async {
                  if (_newWorkerEmailCtrl.text.trim().isEmpty) return;
                  try {
                    await ApiService.grantWorkspaceMember(
                      email: _newWorkerEmailCtrl.text.trim(),
                      role: 'worker',
                      assignedAreaId: _newWorkerArea,
                      assignedWardNo: _newWorkerWard,
                    );
                    _newWorkerEmailCtrl.clear();
                    _showToast(l.t('ফিল্ড কর্মী যুক্ত হয়েছে।', 'Field worker granted.'));
                    _loadAll(silent: true);
                  } catch (e) {
                    setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
                  }
                },
                icon: const Icon(Icons.person_add_alt_1_rounded, size: 17),
                label: Text(l.t('কর্মী যুক্ত করুন', 'Add Field Worker')),
              ),
              if (_workerGrants.isNotEmpty) ...[
                const SizedBox(height: 12),
                ..._workerGrants.map((wg) => _grantTile(
                      title: wg.accountName ?? wg.email,
                      subtitle: '${wg.email} · ${wg.areaNameBn} (${l.wardLabel(wg.assignedWardNo)})',
                      active: wg.userId != null,
                      l: l,
                      onRevoke: () async {
                        await ApiService.revokeWorkspaceMember(wg.id);
                        _loadAll(silent: true);
                      },
                    )),
              ],
            ],
          ),
        ),

        if (_wsResets.isNotEmpty) ...[
          const SizedBox(height: 12),
          SoftCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l.t('পাসওয়ার্ড রিসেট কোড', 'Active Password Reset Codes'), style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                const SizedBox(height: 8),
                ..._wsResets.map((r) => Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(color: AppColors.sunSoft, borderRadius: BorderRadius.circular(12)),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(child: Text(r.email, overflow: TextOverflow.ellipsis, style: AppTheme.geo(12))),
                          Text(r.code, style: AppTheme.geo(13, weight: FontWeight.w700, letterSpacing: 1.5)),
                        ],
                      ),
                    )),
              ],
            ),
          ),
        ],
      ],
    );
  }

  // EXCLUSIVE SUPER ADMIN TAB (fardintanvir286@gmail.com ONLY!)
  Widget _buildSuperAdminTab(LangController l) {
    final activeAdmins = _adminGrants.where((g) => g.isActive).toList();
    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 2, 14, 96),
      children: [
        SoftCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const InkIconTile(icon: Icons.shield_outlined, size: 38, iconSize: 19, bg: AppColors.ink, fg: AppColors.sun),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l.t('মাস্টার অ্যাডমিন কন্ট্রোল', 'Master Admin Control'), style: AppTheme.bn(15, weight: FontWeight.w700)),
                        Text(l.t('প্রতিটি নতুন অ্যাডমিনের জন্য আলাদা ডাটা স্পেস তৈরি হবে', 'Each Admin gets an isolated workspace'), style: AppTheme.bn(11.5, color: AppColors.ash)),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              TextField(controller: _newAdminEmailCtrl, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(hintText: 'newadmin@gmail.com')),
              const SizedBox(height: 8),
              TextField(controller: _newAdminWsCtrl, decoration: InputDecoration(hintText: l.t('ওয়ার্কস্পেসের নাম (ঐচ্ছিক)', 'Workspace Name (optional)'))),
              const SizedBox(height: 10),
              ElevatedButton.icon(
                onPressed: () async {
                  if (_newAdminEmailCtrl.text.trim().isEmpty) return;
                  try {
                    await ApiService.grantAdminAccess(email: _newAdminEmailCtrl.text.trim(), workspaceName: _newAdminWsCtrl.text.trim());
                    _newAdminEmailCtrl.clear();
                    _newAdminWsCtrl.clear();
                    _showToast(l.t('আলাদা ওয়ার্কস্পেসসহ অ্যাডমিন এক্সেস দেওয়া হয়েছে।', 'Admin access granted with isolated workspace.'));
                    _loadAll(silent: true);
                  } catch (e) {
                    setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
                  }
                },
                icon: const Icon(Icons.add_rounded, size: 17),
                label: Text(l.t('অ্যাডমিন এক্সেস দিন', 'Grant Admin Access')),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SoftCard(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l.t('অনুমোদিত অ্যাডমিন ও ওয়ার্কস্পেস', 'Authorized Admins & Workspaces'), style: AppTheme.bn(14, weight: FontWeight.w700)),
              const SizedBox(height: 8),
              if (activeAdmins.isEmpty)
                Text(l.t('এখনো অন্য কোনো অ্যাডমিন যুক্ত হয়নি।', 'No other Admins granted yet.'), style: AppTheme.bn(12, color: AppColors.ash))
              else
                ...activeAdmins.map((g) => Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(16)),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(g.workspaceName, style: AppTheme.bn(13, weight: FontWeight.w700)),
                                Text(g.email, style: AppTheme.geo(11.5, color: AppColors.ash)),
                              ],
                            ),
                          ),
                          OutlinedButton(
                            style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6)),
                            onPressed: () {
                              _switchWorkspace(g.workspaceId);
                              setState(() => _tab = 'map');
                            },
                            child: Text(l.t('দেখুন', 'Inspect'), style: const TextStyle(fontSize: 11)),
                          ),
                          IconButton(
                            onPressed: () async {
                              await ApiService.revokeAdminAccess(g.id);
                              _loadAll(silent: true);
                            },
                            icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
                          ),
                        ],
                      ),
                    )),
            ],
          ),
        ),
        if (_superResets.isNotEmpty) ...[
          const SizedBox(height: 12),
          SoftCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l.t('সক্রিয় পাসওয়ার্ড রিসেট কোড', 'All Active Password Reset Codes'), style: AppTheme.bn(13.5, weight: FontWeight.w700)),
                const SizedBox(height: 8),
                ..._superResets.map((r) => Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(color: AppColors.sunSoft, borderRadius: BorderRadius.circular(12)),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(child: Text(r.email, overflow: TextOverflow.ellipsis, style: AppTheme.geo(12))),
                          Text(r.code, style: AppTheme.geo(13, weight: FontWeight.w700, letterSpacing: 1.5)),
                        ],
                      ),
                    )),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget _grantTile({
    required String title,
    required String subtitle,
    required bool active,
    required LangController l,
    required VoidCallback onRevoke,
  }) {
    return Container(
      margin: const EdgeInsets.only(bottom: 7),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(14)),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(child: Text(title, overflow: TextOverflow.ellipsis, style: AppTheme.bn(12.5, weight: FontWeight.w700))),
                    const SizedBox(width: 6),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1.5),
                      decoration: BoxDecoration(
                        color: active ? AppColors.emeraldSoft : AppColors.sunSoft,
                        borderRadius: BorderRadius.circular(99),
                      ),
                      child: Text(
                        active ? l.t('সক্রিয়', 'Active') : l.t('বাকি', 'Invited'),
                        style: AppTheme.bn(9.5, weight: FontWeight.w700, color: active ? AppColors.emerald : const Color(0xFF9A6F00)),
                      ),
                    ),
                  ],
                ),
                Text(subtitle, overflow: TextOverflow.ellipsis, style: AppTheme.bn(11, color: AppColors.ash)),
              ],
            ),
          ),
          IconButton(
            onPressed: onRevoke,
            icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
          ),
        ],
      ),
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
            radius: 16,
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
