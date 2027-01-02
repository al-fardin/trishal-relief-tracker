import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'config.dart';
import 'models.dart';

class ApiService {
  static const _tokenKey = 'trishal_fl_auth_token_v2';
  static const _wsOverrideKey = 'trishal_fl_ws_override_v2';
  static const _locQueueKey = 'trishal_fl_loc_queue';
  static const _subQueueKey = 'trishal_fl_sub_queue';
  static Timer? _keepAliveTimer;

  static String _token = '';
  static String _workspaceOverride = '';

  static String get authToken => _token;
  static String get workspaceOverride => _workspaceOverride;

  static Future<void> loadSessionPrefs() async {
    final prefs = await SharedPreferences.getInstance();
    _token = prefs.getString(_tokenKey) ?? '';
    _workspaceOverride = prefs.getString(_wsOverrideKey) ?? '';
  }

  static Future<void> setAuthToken(String token) async {
    _token = token;
    final prefs = await SharedPreferences.getInstance();
    if (token.isEmpty) {
      await prefs.remove(_tokenKey);
    } else {
      await prefs.setString(_tokenKey, token);
    }
  }

  static Future<void> setWorkspaceOverride(String wsId) async {
    _workspaceOverride = wsId;
    final prefs = await SharedPreferences.getInstance();
    if (wsId.isEmpty) {
      await prefs.remove(_wsOverrideKey);
    } else {
      await prefs.setString(_wsOverrideKey, wsId);
    }
  }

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

  static Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
  }) async {
    final uri = Uri.parse('${AppConfig.baseUrl}$path').replace(queryParameters: query);
    final headers = <String, String>{'Content-Type': 'application/json'};
    if (_token.isNotEmpty) headers['Authorization'] = 'Bearer $_token';
    if (_workspaceOverride.isNotEmpty) headers['x-workspace-id'] = _workspaceOverride;

    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        late http.Response res;
        final future = switch (method) {
          'GET' => http.get(uri, headers: headers),
          'POST' => http.post(uri, headers: headers, body: jsonEncode(body ?? {})),
          'PATCH' => http.patch(uri, headers: headers, body: jsonEncode(body ?? {})),
          'DELETE' => http.delete(uri, headers: headers),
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
    final q = <String, String>{'token': _token};
    if (_workspaceOverride.isNotEmpty) q['workspace_id'] = _workspaceOverride;
    final uri = Uri.parse(AppConfig.wsUrl).replace(queryParameters: q);
    return WebSocketChannel.connect(uri);
  }

  // --- AUTH ---
  static Future<({AuthUserModel user, SessionModel? activeSession, String token})> login(
    String email,
    String password,
  ) async {
    final data = await _request('POST', '/api/auth/login', body: {'email': email.trim(), 'password': password});
    final token = data['token']?.toString() ?? '';
    await setAuthToken(token);
    await setWorkspaceOverride('');
    return (
      user: AuthUserModel.fromJson(Map<String, dynamic>.from(data['user'] as Map)),
      activeSession: data['activeSession'] != null
          ? SessionModel.fromJson(Map<String, dynamic>.from(data['activeSession'] as Map))
          : null,
      token: token,
    );
  }

  static Future<({AuthUserModel user, SessionModel? activeSession, String token})> register({
    required String name,
    required String email,
    required String password,
    String recoveryAnswer = '',
  }) async {
    final data = await _request('POST', '/api/auth/register', body: {
      'name': name.trim(),
      'email': email.trim(),
      'password': password,
      'recovery_answer': recoveryAnswer.trim(),
    });
    final token = data['token']?.toString() ?? '';
    await setAuthToken(token);
    await setWorkspaceOverride('');
    return (
      user: AuthUserModel.fromJson(Map<String, dynamic>.from(data['user'] as Map)),
      activeSession: data['activeSession'] != null
          ? SessionModel.fromJson(Map<String, dynamic>.from(data['activeSession'] as Map))
          : null,
      token: token,
    );
  }

  static Future<({AuthUserModel user, SessionModel? activeSession})> me() async {
    final data = await _request('GET', '/api/auth/me');
    return (
      user: AuthUserModel.fromJson(Map<String, dynamic>.from(data['user'] as Map)),
      activeSession: data['activeSession'] != null
          ? SessionModel.fromJson(Map<String, dynamic>.from(data['activeSession'] as Map))
          : null,
    );
  }

  static Future<Map<String, dynamic>> forgotPassword(String email) {
    return _request('POST', '/api/auth/forgot-password', body: {'email': email.trim()});
  }

  static Future<Map<String, dynamic>> resetPassword({
    required String email,
    String? code,
    String? recoveryAnswer,
    required String newPassword,
  }) {
    return _request('POST', '/api/auth/reset-password', body: {
      'email': email.trim(),
      if (code != null && code.isNotEmpty) 'code': code.trim(),
      if (recoveryAnswer != null && recoveryAnswer.isNotEmpty) 'recovery_answer': recoveryAnswer.trim(),
      'new_password': newPassword,
    });
  }

  // --- SUPER ADMIN ONLY ---
  static Future<({
    List<WorkspaceSummaryModel> workspaces,
    List<EmailGrantModel> adminGrants,
    List<ActiveResetModel> activeResets,
  })> getSuperOverview() async {
    final data = await _request('GET', '/api/super/overview');
    return (
      workspaces: (data['workspaces'] as List<dynamic>? ?? [])
          .map((e) => WorkspaceSummaryModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
      adminGrants: (data['admin_grants'] as List<dynamic>? ?? [])
          .map((e) => EmailGrantModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
      activeResets: (data['active_resets'] as List<dynamic>? ?? [])
          .map((e) => ActiveResetModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  static Future<void> grantAdminAccess({required String email, String workspaceName = '', String note = ''}) async {
    await _request('POST', '/api/super/admins', body: {
      'email': email.trim(),
      if (workspaceName.trim().isNotEmpty) 'workspace_name': workspaceName.trim(),
      if (note.trim().isNotEmpty) 'note': note.trim(),
    });
  }

  static Future<void> revokeAdminAccess(String grantId) async {
    await _request('DELETE', '/api/super/admins/$grantId');
  }

  // --- WORKSPACE TEAM MANAGEMENT ---
  static Future<({
    WorkspaceSummaryModel? workspace,
    bool canManageSubAdmins,
    List<EmailGrantModel> subAdmins,
    List<EmailGrantModel> workers,
    List<ActiveResetModel> activeResets,
  })> getWorkspaceMembers() async {
    final data = await _request('GET', '/api/workspace/members');
    return (
      workspace: data['workspace'] != null
          ? WorkspaceSummaryModel.fromJson(Map<String, dynamic>.from(data['workspace'] as Map))
          : null,
      canManageSubAdmins: data['can_manage_sub_admins'] == true,
      subAdmins: (data['sub_admins'] as List<dynamic>? ?? [])
          .map((e) => EmailGrantModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
      workers: (data['workers'] as List<dynamic>? ?? [])
          .map((e) => EmailGrantModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
      activeResets: (data['active_resets'] as List<dynamic>? ?? [])
          .map((e) => ActiveResetModel.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  static Future<void> grantWorkspaceMember({
    required String email,
    required String role,
    String assignedAreaId = 'trishal-pourashava',
    int assignedWardNo = 1,
    String note = '',
  }) async {
    await _request('POST', '/api/workspace/members', body: {
      'email': email.trim(),
      'role': role,
      'assigned_area_id': assignedAreaId,
      'assigned_ward_no': assignedWardNo,
      'note': note.trim(),
    });
  }

  static Future<void> revokeWorkspaceMember(String grantId) async {
    await _request('DELETE', '/api/workspace/members/$grantId');
  }

  // --- AREAS & SURVEY DATA ---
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

  static Future<List<SessionModel>> getSessions({String? workerId}) async {
    final q = <String, String>{};
    if (workerId != null && workerId.isNotEmpty) q['worker_id'] = workerId;
    final data = await _request('GET', '/api/sessions', query: q.isEmpty ? null : q);
    return (data['sessions'] as List<dynamic>? ?? [])
        .map((e) => SessionModel.fromJson(Map<String, dynamic>.from(e as Map)))
        .toList();
  }

  static Future<SessionModel> startSession({
    required String areaId,
    required int wardNo,
    required double lat,
    required double lng,
    required double accuracy,
    String source = 'gps',
  }) async {
    final data = await _request('POST', '/api/sessions/start', body: {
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
