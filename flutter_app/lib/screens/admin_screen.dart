import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../api_service.dart';
import '../config.dart';
import '../i18n.dart';
import '../models.dart';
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
  final String _statusFilter = 'all';

  BeneficiaryModel? _selectedBeneficiary;
  SessionModel? _pathwaySession;
  List<LocationPointModel> _pathwayPoints = [];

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
        ApiService.getBeneficiaries(areaId: _areaFilter, wardNo: _wardFilter, status: _statusFilter),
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
      if (res.points.isNotEmpty) {
        final last = res.points.last;
        _mapController.move(LatLng(last.lat, last.lng), 17);
      }
    } catch (_) {}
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

  void _openInspectorSheet(BeneficiaryModel b) {
    setState(() => _selectedBeneficiary = b);
    _mapController.move(LatLng(b.lat, b.lng), 20);
    if (b.sessionId != null && _pathwaySession?.id != b.sessionId) {
      _loadPathway(b.sessionId!);
    }

    final l = widget.lang;
    final noteCtrl = TextEditingController(text: b.adminNote);

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.carbon,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.zero,
        side: BorderSide(color: AppColors.borderStrong),
      ),
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.62,
        maxChildSize: 0.92,
        minChildSize: 0.35,
        builder: (_, scrollCtrl) => ListView(
          controller: scrollCtrl,
          padding: const EdgeInsets.all(14),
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
                          Flexible(
                            child: Text(b.fullName, style: AppTheme.bn(16, weight: FontWeight.w700)),
                          ),
                          const SizedBox(width: 8),
                          Text('${b.trustScore}%', style: AppTheme.geo(13, weight: FontWeight.w700, color: AppColors.signal)),
                        ],
                      ),
                      Text(
                        '${b.fatherOrHusband} · ${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)}, ${l.wardLabel(b.wardNo)}',
                        style: AppTheme.bn(11, color: AppColors.muted),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.pop(ctx),
                  icon: const Icon(Icons.close, size: 18, color: AppColors.white),
                ),
              ],
            ),
            const Divider(color: AppColors.hairline, height: 18),
            Row(
              children: [
                Expanded(child: _metricBox(l.t('প্রায়োরিটি', 'Priority'), '${b.priorityScore} / 100', highlight: true)),
                const SizedBox(width: 8),
                Expanded(child: _metricBox(l.t('সরকারি সহায়তা', 'Govt Aid'), l.aidLabel(b.govtAidStatus))),
              ],
            ),
            if (b.govtAidDetail.isNotEmpty) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(8),
                decoration: const BoxDecoration(
                  color: AppColors.graphite,
                  border: Border(left: BorderSide(color: AppColors.signal, width: 2)),
                ),
                child: Text(
                  '${b.govtAidProgram.isNotEmpty ? '${b.govtAidProgram}: ' : ''}${b.govtAidDetail}',
                  style: AppTheme.bn(12),
                ),
              ),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
                    onPressed: () {
                      Navigator.pop(ctx);
                      _mapController.move(LatLng(b.lat, b.lng), 21);
                    },
                    child: Text(l.t('ছাদ জুম (HD)', 'Rooftop (HD)'), style: const TextStyle(fontSize: 12)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () async {
                      final url = Uri.parse('https://www.google.com/maps/@${b.lat},${b.lng},21z/data=!3m1!1e3');
                      await launchUrl(url, mode: LaunchMode.externalApplication);
                    },
                    child: const Text('Google Maps ↗', style: TextStyle(fontSize: 12)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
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
                    highlight: b.nearWorkerHome,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(child: _metricBox(l.t('ছবি ↔ সাবমিট', 'Photo ↔ Submit'), l.formatDist(b.photoSubmitDistanceM))),
              ],
            ),
            if (b.fraudFlags.isNotEmpty) ...[
              const SizedBox(height: 10),
              ...b.fraudFlags.map(
                (f) => Container(
                  margin: const EdgeInsets.only(bottom: 6),
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFF1A120D),
                    border: Border.all(color: AppColors.signal.withValues(alpha: 0.55)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(l.isBn ? f.titleBn : f.code, style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.signal)),
                      Text(f.detailBn, style: AppTheme.bn(11, color: AppColors.white.withValues(alpha: 0.8))),
                    ],
                  ),
                ),
              ),
            ],
            if (b.housePhotoPath != null && b.housePhotoPath!.isNotEmpty) ...[
              const SizedBox(height: 10),
              Image.network(
                b.housePhotoPath!.startsWith('http') ? b.housePhotoPath! : '${AppConfig.baseUrl}${b.housePhotoPath}',
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => const SizedBox.shrink(),
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              controller: noteCtrl,
              decoration: InputDecoration(hintText: l.t('নোট...', 'Note...')),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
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
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppColors.signal,
                      side: const BorderSide(color: AppColors.signal),
                    ),
                    onPressed: () async {
                      await ApiService.verifyBeneficiary(b.id, 'flagged', noteCtrl.text);
                      if (ctx.mounted) Navigator.pop(ctx);
                      _loadAll(silent: true);
                    },
                    child: Text(l.t('ফ্ল্যাগ', 'Flag'), style: const TextStyle(fontSize: 12)),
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
            const SizedBox(height: 6),
            OutlinedButton(
              onPressed: () async {
                await ApiService.peerVerifyBeneficiary(b.id, !b.peerVerified, l.t('অ্যাডমিন ক্রস-চেক', 'Admin Cross-Check'));
                if (ctx.mounted) Navigator.pop(ctx);
                _loadAll(silent: true);
              },
              child: Text(
                b.peerVerified ? l.t('ক্রস-চেক সম্পন্ন ✓', 'Cross-Checked ✓') : l.t('ক্রস-চেক মার্ক করুন', 'Mark Cross-Check'),
                style: const TextStyle(fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _metricBox(String label, String value, {bool highlight = false}) {
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppTheme.bn(10, color: AppColors.muted)),
          const SizedBox(height: 2),
          Text(
            value,
            style: AppTheme.geo(12, weight: FontWeight.w600, color: highlight ? AppColors.signal : AppColors.white),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;

    return Scaffold(
      body: Column(
        children: [
          // 4-Cell Compact KPI Strip
          Container(
            margin: const EdgeInsets.fromLTRB(10, 10, 10, 6),
            decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
            child: IntrinsicHeight(
              child: Row(
                children: [
                  _kpiCell(l.t('লাইভ', 'Live'), '${_stats.activeWorkers}', _wsConnected ? 'ON' : '...', highlightTag: _wsConnected),
                  const VerticalDivider(width: 1, color: AppColors.hairline),
                  _kpiCell(l.t('তালিকা', 'Entries'), '${_stats.totalBeneficiaries}', '[01]'),
                  const VerticalDivider(width: 1, color: AppColors.hairline),
                  _kpiCell(l.t('জরুরি', 'Urgent'), '${_stats.criticalEligible}', '[02]', highlightValue: true),
                  const VerticalDivider(width: 1, color: AppColors.hairline),
                  _kpiCell(l.t('ফ্ল্যাগ', 'Flagged'), '${_stats.flagged}', '[03]'),
                ],
              ),
            ),
          ),

          // Dynamic Union/Pourashava + Ward Filter Strip
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            child: Row(
              children: [
                Expanded(
                  flex: 3,
                  child: _dropdownBox<String>(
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
                const SizedBox(width: 6),
                Expanded(
                  flex: 2,
                  child: _dropdownBox<String>(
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
                const SizedBox(width: 6),
                InkWell(
                  onTap: () => _loadAll(),
                  child: Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
                    child: const Icon(Icons.refresh, size: 16, color: AppColors.white),
                  ),
                ),
              ],
            ),
          ),

          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(border: Border.all(color: AppColors.signal)),
                child: Text(_error!, style: AppTheme.geo(11, color: AppColors.signal)),
              ),
            ),

          Expanded(
            child: _loading && _areas.isEmpty
                ? const Center(child: CircularProgressIndicator(color: AppColors.signal, strokeWidth: 1.8))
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
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(
          color: AppColors.obsidian,
          border: Border(top: BorderSide(color: AppColors.hairline)),
        ),
        child: BottomNavigationBar(
          currentIndex: _tabIndex,
          onTap: (idx) {
            setState(() => _tabIndex = idx);
            if (idx == 2 || idx == 4) _loadAll(silent: true);
          },
          type: BottomNavigationBarType.fixed,
          backgroundColor: AppColors.obsidian,
          selectedItemColor: AppColors.signal,
          unselectedItemColor: AppColors.muted,
          selectedFontSize: 10,
          unselectedFontSize: 10,
          items: [
            BottomNavigationBarItem(icon: const Icon(Icons.map_outlined, size: 20), label: l.t('ম্যাপ', 'Map')),
            BottomNavigationBarItem(icon: const Icon(Icons.list_alt, size: 20), label: l.t('তালিকা', 'List')),
            BottomNavigationBarItem(icon: const Icon(Icons.description_outlined, size: 20), label: l.t('রিপোর্ট', 'Report')),
            BottomNavigationBarItem(icon: const Icon(Icons.people_outline, size: 20), label: l.t('কর্মী', 'Team')),
            BottomNavigationBarItem(icon: const Icon(Icons.history, size: 20), label: l.t('লগ', 'Log')),
          ],
        ),
      ),
    );
  }

  Widget _kpiCell(String label, String val, String tag, {bool highlightTag = false, bool highlightValue = false}) {
    return Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(label, style: AppTheme.bn(10, color: AppColors.muted)),
                Text(tag, style: AppTheme.geo(9, color: highlightTag ? AppColors.signal : AppColors.muted)),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              val,
              style: AppTheme.geo(19, weight: FontWeight.w400, color: highlightValue ? AppColors.signal : AppColors.white),
            ),
          ],
        ),
      ),
    );
  }

  Widget _dropdownBox<T>({
    required T value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?>? onChanged,
  }) {
    return Container(
      height: 34,
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.carbon,
          style: AppTheme.bn(12, color: AppColors.white),
          items: items,
          onChanged: onChanged,
        ),
      ),
    );
  }

  Widget _buildMapTab(LangController l) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(10, 4, 10, 14),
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
            onSelectBeneficiary: _openInspectorSheet,
            workerHome: (_pathwaySession?.homeLat != null && _pathwaySession?.homeLng != null)
                ? LatLng(_pathwaySession!.homeLat!, _pathwaySession!.homeLng!)
                : null,
          ),
        ),
        const SizedBox(height: 10),
        BracketCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('পাথওয়ে সেশন', 'Pathway Sessions'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.signal)),
                  Text('[01]', style: AppTheme.geo(10, color: AppColors.muted)),
                ],
              ),
              const SizedBox(height: 8),
              ..._sessions.take(5).map((s) {
                final selected = _pathwaySession?.id == s.id;
                return InkWell(
                  onTap: () => _loadPathway(s.id),
                  child: Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: selected ? const Color(0xFF181410) : AppColors.obsidian,
                      border: Border.all(color: selected ? AppColors.signal : AppColors.hairline),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(s.workerName, style: AppTheme.bn(12, weight: FontWeight.w600)),
                            Text(
                              '${l.areaName(_findArea(s.areaId), fallbackBn: s.areaNameBn, fallbackEn: s.areaNameEn)} · ${l.wardLabel(s.wardNo)}',
                              style: AppTheme.bn(10, color: AppColors.muted),
                            ),
                          ],
                        ),
                        Text(
                          s.status == 'active' ? 'LIVE' : l.formatDist(s.totalDistanceM),
                          style: AppTheme.geo(11, color: s.status == 'active' ? AppColors.signal : AppColors.muted),
                        ),
                      ],
                    ),
                  ),
                );
              }),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('সাবমিশন', 'Submissions'), style: AppTheme.bn(12, weight: FontWeight.w700)),
                  Text('[${_beneficiaries.length}]', style: AppTheme.geo(10, color: AppColors.signal)),
                ],
              ),
              const SizedBox(height: 8),
              ..._beneficiaries.map((b) => InkWell(
                    onTap: () => _openInspectorSheet(b),
                    child: Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(color: AppColors.obsidian, border: Border.all(color: AppColors.hairline)),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(b.fullName, style: AppTheme.bn(12, weight: FontWeight.w600)),
                                Text(
                                  '${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)} · ${l.wardLabel(b.wardNo)}',
                                  style: AppTheme.bn(10, color: AppColors.muted),
                                ),
                              ],
                            ),
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                '${b.trustScore}%',
                                style: AppTheme.geo(
                                  12,
                                  weight: FontWeight.w600,
                                  color: b.verificationStatus == 'flagged' ? AppColors.signal : AppColors.white,
                                ),
                              ),
                              Text(l.statusLabel(b.verificationStatus), style: AppTheme.bn(10, color: AppColors.muted)),
                            ],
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
      padding: const EdgeInsets.all(10),
      itemCount: _beneficiaries.length,
      itemBuilder: (_, idx) {
        final b = _beneficiaries[idx];
        return InkWell(
          onTap: () {
            setState(() => _tabIndex = 0);
            _openInspectorSheet(b);
          },
          child: Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(b.fullName, style: AppTheme.bn(13, weight: FontWeight.w700)),
                      Text(
                        '${l.areaName(_findArea(b.areaId), fallbackBn: b.areaNameBn, fallbackEn: b.areaNameEn)} · ${l.wardLabel(b.wardNo)} · ${l.aidLabel(b.govtAidStatus)}',
                        style: AppTheme.bn(11, color: AppColors.muted),
                      ),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text('P${b.priorityScore}', style: AppTheme.geo(13, weight: FontWeight.w700, color: AppColors.signal)),
                    Text('${b.trustScore}%', style: AppTheme.geo(11, color: AppColors.white)),
                  ],
                ),
              ],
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
      padding: const EdgeInsets.all(10),
      children: [
        BracketCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('PUBLIC REPORT', style: AppTheme.geo(10, color: AppColors.signal)),
              Text(l.t('ত্রিশাল — যোগ্য তালিকা', 'Trishal — Eligible List'), style: AppTheme.bn(16, weight: FontWeight.w700)),
              if (summary != null) ...[
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(child: _metricBox(l.t('যোগ্য', 'Eligible'), '${summary['total_eligible'] ?? 0}')),
                    const SizedBox(width: 6),
                    Expanded(child: _metricBox(l.t('জরুরি', 'Critical'), '${summary['critical_count'] ?? 0}', highlight: true)),
                    const SizedBox(width: 6),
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
          return Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${kv.key + 1}. ${e['full_name']}', style: AppTheme.bn(13, weight: FontWeight.w700)),
                      Text(
                        '${e['area_name_bn']} · ${l.wardLabel((e['ward_no'] as num).toInt())} · ${e['phone_masked']}',
                        style: AppTheme.bn(11, color: AppColors.muted),
                      ),
                    ],
                  ),
                ),
                Text('${e['priority_score']}', style: AppTheme.geo(15, weight: FontWeight.w700, color: AppColors.signal)),
              ],
            ),
          );
        }),
      ],
    );
  }

  Widget _buildWorkersAreasTab(LangController l) {
    return ListView(
      padding: const EdgeInsets.all(10),
      children: [
        BracketCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(l.t('অ্যাডমিন পারমিশন অনুরোধ', 'Admin Permission Requests'), style: AppTheme.bn(12, weight: FontWeight.w700, color: AppColors.signal)),
                  Text('[${_pendingAdmins.length}]', style: AppTheme.geo(10, color: AppColors.signal)),
                ],
              ),
              const SizedBox(height: 6),
              if (_pendingAdmins.isEmpty)
                Text(l.t('কোনো অপেক্ষমাণ অনুরোধ নেই।', 'No pending admin requests.'), style: AppTheme.bn(11, color: AppColors.muted))
              else
                ..._pendingAdmins.map(
                  (req) => Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(color: const Color(0xFF17110D), border: Border.all(color: AppColors.signal.withValues(alpha: 0.5))),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(req.name, style: AppTheme.bn(12, weight: FontWeight.w700)),
                              Text(req.phone, style: AppTheme.geo(10, color: AppColors.muted)),
                              if (req.requestNote.isNotEmpty) Text(req.requestNote, style: AppTheme.bn(10, color: AppColors.white)),
                            ],
                          ),
                        ),
                        ElevatedButton(
                          onPressed: () async {
                            await ApiService.decideAdminRequest(req.id, 'approved');
                            _loadAll(silent: true);
                          },
                          child: Text(l.t('অনুমোদন', 'Approve'), style: const TextStyle(fontSize: 11)),
                        ),
                        const SizedBox(width: 4),
                        OutlinedButton(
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
        const SizedBox(height: 12),
        Text(l.t('ফিল্ড কর্মী', 'Field Workers'), style: AppTheme.bn(13, weight: FontWeight.w700, color: AppColors.signal)),
        const SizedBox(height: 6),
        ..._workers.map(
          (w) => Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(w.name, style: AppTheme.bn(13, weight: FontWeight.w700)),
                    Text(
                      '${l.areaName(_findArea(w.assignedAreaId), fallbackBn: w.areaNameBn, fallbackEn: w.areaNameEn)} · ${l.wardLabel(w.assignedWardNo)} · ${w.phone}',
                      style: AppTheme.bn(11, color: AppColors.muted),
                    ),
                  ],
                ),
                Text('${w.totalSubmissions}', style: AppTheme.geo(14, color: AppColors.white)),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          l.t('ইউনিয়ন / পৌরসভা ওয়ার্ড সংখ্যা', 'Union / Pourashava Ward Count'),
          style: AppTheme.bn(13, weight: FontWeight.w700, color: AppColors.signal),
        ),
        const SizedBox(height: 6),
        ..._areas.map(
          (a) => Container(
            margin: const EdgeInsets.only(bottom: 6),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(child: Text(l.areaName(a), style: AppTheme.bn(12))),
                Row(
                  children: [
                    IconButton(
                      constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                      padding: EdgeInsets.zero,
                      onPressed: () async {
                        if (a.wards <= 1) return;
                        await ApiService.updateAreaWards(a.id, a.wards - 1);
                        _loadAll(silent: true);
                      },
                      icon: const Icon(Icons.remove, size: 16),
                    ),
                    Text('${a.wards}', style: AppTheme.geo(13, weight: FontWeight.w700, color: AppColors.signal)),
                    IconButton(
                      constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                      padding: EdgeInsets.zero,
                      onPressed: () async {
                        if (a.wards >= 30) return;
                        await ApiService.updateAreaWards(a.id, a.wards + 1);
                        _loadAll(silent: true);
                      },
                      icon: const Icon(Icons.add, size: 16),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildAuditTab(LangController l) {
    return ListView.builder(
      padding: const EdgeInsets.all(10),
      itemCount: _auditLogs.length,
      itemBuilder: (_, idx) {
        final log = _auditLogs[idx];
        return Container(
          margin: const EdgeInsets.only(bottom: 6),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(color: AppColors.carbon, border: Border.all(color: AppColors.hairline)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(log['action']?.toString() ?? '', style: AppTheme.geo(10, color: AppColors.signal)),
              Text(log['summary_bn']?.toString() ?? '', style: AppTheme.bn(12)),
            ],
          ),
        );
      },
    );
  }
}
