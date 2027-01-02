import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'config.dart';
import 'models.dart';

class ApiService {
  static const _locQueueKey = 'trishal_fl_loc_queue';
  static const _subQueueKey = 'trishal_fl_sub_queue';
  static Timer? _keepAliveTimer;

  /// Pings Render backend every 10 minutes while app is active so free-tier stays responsive
  static void startKeepAlivePing() {
    _keepAliveTimer?.cancel();
    _keepAliveTimer = Timer.periodic(const Duration(minutes: 10), (_) {
      ping().catchError((_) => false);
    });
  }

  static Future<bool> ping() async {
    try {
      final res = await http
          .get(Uri.parse('${AppConfig.baseUrl}/api/ping'))
          .timeout(const Duration(seconds: 20));
      return res.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Resilient request wrapper that retries once on Render cold-start timeout/502/503
  static Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
  }) async {
    final uri = Uri.parse('${AppConfig.baseUrl}$path').replace(queryParameters: query);
    final headers = {'Content-Type': 'application/json'};

    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        late http.Response res;
        final future = switch (method) {
          'GET' => http.get(uri, headers: headers),
          'POST' => http.post(uri, headers: headers, body: jsonEncode(body ?? {})),
          'PATCH' => http.patch(uri, headers: headers, body: jsonEncode(body ?? {})),
          _ => http.get(uri, headers: headers),
        };
        res = await future.timeout(const Duration(seconds: 25));

        if ((res.statusCode == 502 || res.statusCode == 503 || res.statusCode == 504) && attempt == 0) {
          await Future.delayed(const Duration(seconds: 3));
          continue;
        }

        final decoded = res.body.isNotEmpty ? jsonDecode(res.body) : <String, dynamic>{};
        if (res.statusCode >= 400) {
          throw Exception(decoded is Map ? (decoded['error'] ?? 'HTTP ${res.statusCode}') : 'HTTP ${res.statusCode}');
        }
        return decoded is Map<String, dynamic> ? decoded : <String, dynamic>{};
      } on TimeoutException {
        if (attempt == 0) {
          await Future.delayed(const Duration(seconds: 2));
          continue;
        }
        rethrow;
      }
    }
    throw Exception('Server unreachable');
  }

  static WebSocketChannel connectWebSocket() {
    return WebSocketChannel.connect(Uri.parse(AppConfig.wsUrl));
  }

  static Future<List<AreaModel>> getAreas() async {
    final data = await _request('GET', '/api/areas');
    return (data['areas'] as List<dynamic>? ?? [])
        .map((e) => AreaModel.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  static Future<void> updateAreaWards(String areaId, int wards) async {
    await _request('PATCH', '/api/areas/$areaId', body: {'wards': wards});
  }

  static Future<StatsModel> getStats() async {
    final data = await _request('GET', '/api/stats');
    return StatsModel.fromJson(data);
  }

  static Future<List<WorkerModel>> getWorkers() async {
    final data = await _request('GET', '/api/workers');
    return (data['workers'] as List<dynamic>? ?? [])
        .map((e) => WorkerModel.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  static Future<void> createWorker(Map<String, dynamic> payload) async {
    await _request('POST', '/api/workers', body: payload);
  }

  static Future<({WorkerModel user, SessionModel? activeSession})> login(String phone, String pin) async {
    final data = await _request('POST', '/api/auth/login', body: {'phone': phone, 'pin': pin});
    return (
      user: WorkerModel.fromJson(Map<String, dynamic>.from(data['user'] as Map)),
      activeSession: data['activeSession'] != null
          ? SessionModel.fromJson(Map<String, dynamic>.from(data['activeSession'] as Map))
          : null,
    );
  }

  static Future<Map<String, dynamic>> register({
    required String name,
    required String phone,
    required String pin,
    required String role,
    required String assignedAreaId,
    required int assignedWardNo,
    String inviteCode = '',
    String requestNote = '',
  }) async {
    return _request('POST', '/api/auth/register', body: {
      'name': name,
      'phone': phone,
      'pin': pin,
      'role': role,
      'assigned_area_id': assignedAreaId,
      'assigned_ward_no': assignedWardNo,
      'invite_code': inviteCode,
      'request_note': requestNote,
    });
  }

  static Future<({List<WorkerModel> pending, List<WorkerModel> admins})> getAdminRequests() async {
    final data = await _request('GET', '/api/admin/requests');
    return (
      pending: (data['pending'] as List<dynamic>? ?? [])
          .map((e) => WorkerModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
      admins: (data['admins'] as List<dynamic>? ?? [])
          .map((e) => WorkerModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  static Future<void> decideAdminRequest(String id, String decision) async {
    await _request('PATCH', '/api/admin/requests/$id', body: {'decision': decision});
  }

  static Future<void> promoteUserRole(String id, String role) async {
    await _request('PATCH', '/api/admin/promote/$id', body: {'role': role});
  }

  static Future<List<SessionModel>> getSessions({String? workerId}) async {
    final q = <String, String>{};
    if (workerId != null && workerId.isNotEmpty) q['worker_id'] = workerId;
    final data = await _request('GET', '/api/sessions', query: q.isEmpty ? null : q);
    return (data['sessions'] as List<dynamic>? ?? [])
        .map((e) => SessionModel.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  static Future<SessionModel> startSession({
    required String workerId,
    required String areaId,
    required int wardNo,
    required double lat,
    required double lng,
    required double accuracy,
    String source = 'gps',
  }) async {
    final data = await _request('POST', '/api/sessions/start', body: {
      'worker_id': workerId,
      'area_id': areaId,
      'ward_no': wardNo,
      'lat': lat,
      'lng': lng,
      'accuracy': accuracy,
      'source': source,
    });
    return SessionModel.fromJson(Map<String, dynamic>.from(data['session'] as Map));
  }

  static Future<void> endSession(String sessionId) async {
    await _request('POST', '/api/sessions/$sessionId/end');
  }

  static Future<({SessionModel session, List<LocationPointModel> points})> getSessionPathway(String id) async {
    final data = await _request('GET', '/api/sessions/$id/pathway');
    return (
      session: SessionModel.fromJson(Map<String, dynamic>.from(data['session'] as Map)),
      points: (data['points'] as List<dynamic>? ?? [])
          .map((e) => LocationPointModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  static Future<void> sendLocations(List<Map<String, dynamic>> points) async {
    await _request('POST', '/api/locations', body: {'points': points});
  }

  static Future<List<BeneficiaryModel>> getBeneficiaries({
    String areaId = 'all',
    String wardNo = 'all',
    String status = 'all',
    String search = '',
  }) async {
    final q = <String, String>{};
    if (areaId != 'all') q['area_id'] = areaId;
    if (wardNo != 'all') q['ward_no'] = wardNo;
    if (status != 'all') q['status'] = status;
    if (search.trim().isNotEmpty) q['search'] = search.trim();
    final data = await _request('GET', '/api/beneficiaries', query: q);
    return (data['beneficiaries'] as List<dynamic>? ?? [])
        .map((e) => BeneficiaryModel.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  static Future<BeneficiaryModel> createBeneficiary(Map<String, dynamic> payload) async {
    final data = await _request('POST', '/api/beneficiaries', body: payload);
    return BeneficiaryModel.fromJson(Map<String, dynamic>.from(data['beneficiary'] as Map));
  }

  static Future<BeneficiaryModel> verifyBeneficiary(String id, String status, String note) async {
    final data = await _request('PATCH', '/api/beneficiaries/$id/verify', body: {
      'status': status,
      'admin_note': note,
    });
    return BeneficiaryModel.fromJson(Map<String, dynamic>.from(data['beneficiary'] as Map));
  }

  static Future<BeneficiaryModel> peerVerifyBeneficiary(String id, bool peerVerified, String by) async {
    final data = await _request('PATCH', '/api/beneficiaries/$id/peer-verify', body: {
      'peer_verified': peerVerified,
      'peer_verified_by': by,
    });
    return BeneficiaryModel.fromJson(Map<String, dynamic>.from(data['beneficiary'] as Map));
  }

  static Future<Map<String, dynamic>> getPublicReport({String areaId = 'all', String wardNo = 'all'}) async {
    final q = <String, String>{};
    if (areaId != 'all') q['area_id'] = areaId;
    if (wardNo != 'all') q['ward_no'] = wardNo;
    return _request('GET', '/api/public-report', query: q);
  }

  static Future<List<Map<String, dynamic>>> getAuditLogs() async {
    final data = await _request('GET', '/api/audit-logs');
    return (data['logs'] as List<dynamic>? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
  }

  // --- OFFLINE QUEUE HELPERS ---
  static Future<void> enqueueLocation(Map<String, dynamic> pt) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_locQueueKey);
    final list = raw != null ? List<dynamic>.from(jsonDecode(raw) as List) : <dynamic>[];
    list.add(pt);
    await prefs.setString(_locQueueKey, jsonEncode(list));
  }

  static Future<void> enqueueSubmission(Map<String, dynamic> sub) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_subQueueKey);
    final list = raw != null ? List<dynamic>.from(jsonDecode(raw) as List) : <dynamic>[];
    list.add(sub);
    await prefs.setString(_subQueueKey, jsonEncode(list));
  }

  static Future<int> getQueueCount() async {
    final prefs = await SharedPreferences.getInstance();
    final l = prefs.getString(_locQueueKey);
    final s = prefs.getString(_subQueueKey);
    final lCount = l != null ? (jsonDecode(l) as List).length : 0;
    final sCount = s != null ? (jsonDecode(s) as List).length : 0;
    return lCount + sCount;
  }

  static Future<int> flushOfflineQueues() async {
    final prefs = await SharedPreferences.getInstance();
    var synced = 0;

    final lRaw = prefs.getString(_locQueueKey);
    if (lRaw != null) {
      final pts = (jsonDecode(lRaw) as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      if (pts.isNotEmpty) {
        try {
          await sendLocations(pts);
          await prefs.remove(_locQueueKey);
          synced += pts.length;
        } catch (_) {}
      }
    }

    final sRaw = prefs.getString(_subQueueKey);
    if (sRaw != null) {
      final subs = (jsonDecode(sRaw) as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      final rem = <Map<String, dynamic>>[];
      for (final item in subs) {
        try {
          await createBeneficiary(item);
          synced++;
        } catch (_) {
          rem.add(item);
        }
      }
      if (rem.isEmpty) {
        await prefs.remove(_subQueueKey);
      } else {
        await prefs.setString(_subQueueKey, jsonEncode(rem));
      }
    }
    return synced;
  }
}
