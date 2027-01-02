class AuthUserModel {
  final String id;
  final String name;
  final String email;
  final String phone;
  final String role; // super_admin | admin | sub_admin | worker | unassigned
  final String? workspaceId;
  final String? workspaceName;
  final String assignedAreaId;
  final int assignedWardNo;
  final String areaNameBn;
  final String areaNameEn;
  final double? areaCenterLat;
  final double? areaCenterLng;
  final double? lastLat;
  final double? lastLng;
  final bool canManageAdmins;
  final bool canManageSubAdmins;
  final bool canManageWorkers;
  final bool canViewAdminPanel;

  AuthUserModel({
    required this.id,
    required this.name,
    required this.email,
    this.phone = '',
    required this.role,
    this.workspaceId,
    this.workspaceName,
    this.assignedAreaId = 'trishal-pourashava',
    this.assignedWardNo = 1,
    this.areaNameBn = '',
    this.areaNameEn = '',
    this.areaCenterLat,
    this.areaCenterLng,
    this.lastLat,
    this.lastLng,
    this.canManageAdmins = false,
    this.canManageSubAdmins = false,
    this.canManageWorkers = false,
    this.canViewAdminPanel = false,
  });

  bool get isSuperAdmin => role == 'super_admin';
  bool get isAdmin => role == 'admin';
  bool get isSubAdmin => role == 'sub_admin';
  bool get isWorker => role == 'worker';
  bool get isUnassigned => role == 'unassigned';

  factory AuthUserModel.fromJson(Map<String, dynamic> j) {
    final perms = Map<String, dynamic>.from((j['permissions'] as Map?) ?? {});
    final role = j['role']?.toString() ?? 'unassigned';
    return AuthUserModel(
      id: j['id']?.toString() ?? '',
      name: j['name']?.toString() ?? '',
      email: j['email']?.toString() ?? '',
      phone: j['phone']?.toString() ?? '',
      role: role,
      workspaceId: j['workspace_id']?.toString(),
      workspaceName: j['workspace_name']?.toString(),
      assignedAreaId: j['assigned_area_id']?.toString() ?? 'trishal-pourashava',
      assignedWardNo: (j['assigned_ward_no'] as num?)?.toInt() ?? 1,
      areaNameBn: j['area_name_bn']?.toString() ?? '',
      areaNameEn: j['area_name_en']?.toString() ?? '',
      areaCenterLat: (j['area_center_lat'] as num?)?.toDouble(),
      areaCenterLng: (j['area_center_lng'] as num?)?.toDouble(),
      lastLat: (j['last_lat'] as num?)?.toDouble(),
      lastLng: (j['last_lng'] as num?)?.toDouble(),
      canManageAdmins: perms['can_manage_admins'] == true || role == 'super_admin',
      canManageSubAdmins: perms['can_manage_sub_admins'] == true || role == 'super_admin' || role == 'admin',
      canManageWorkers: perms['can_manage_workers'] == true || role == 'super_admin' || role == 'admin' || role == 'sub_admin',
      canViewAdminPanel: perms['can_view_admin_panel'] == true || role == 'super_admin' || role == 'admin' || role == 'sub_admin',
    );
  }
}

class WorkspaceSummaryModel {
  final String id;
  final String name;
  final String ownerEmail;
  final int subAdminsCount;
  final int workersCount;
  final int beneficiariesCount;
  final int activeSessionsCount;

  WorkspaceSummaryModel({
    required this.id,
    required this.name,
    required this.ownerEmail,
    this.subAdminsCount = 0,
    this.workersCount = 0,
    this.beneficiariesCount = 0,
    this.activeSessionsCount = 0,
  });

  factory WorkspaceSummaryModel.fromJson(Map<String, dynamic> j) => WorkspaceSummaryModel(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        ownerEmail: j['owner_email']?.toString() ?? '',
        subAdminsCount: (j['sub_admins_count'] as num?)?.toInt() ?? 0,
        workersCount: (j['workers_count'] as num?)?.toInt() ?? 0,
        beneficiariesCount: (j['beneficiaries_count'] as num?)?.toInt() ?? 0,
        activeSessionsCount: (j['active_sessions_count'] as num?)?.toInt() ?? 0,
      );
}

class EmailGrantModel {
  final String id;
  final String email;
  final String role;
  final String workspaceId;
  final String workspaceName;
  final String areaNameBn;
  final int assignedWardNo;
  final String note;
  final bool isActive;
  final String? userId;
  final String? accountName;
  final int totalSubmissions;

  EmailGrantModel({
    required this.id,
    required this.email,
    required this.role,
    required this.workspaceId,
    this.workspaceName = '',
    this.areaNameBn = '',
    this.assignedWardNo = 1,
    this.note = '',
    this.isActive = true,
    this.userId,
    this.accountName,
    this.totalSubmissions = 0,
  });

  factory EmailGrantModel.fromJson(Map<String, dynamic> j) => EmailGrantModel(
        id: j['id']?.toString() ?? '',
        email: j['email']?.toString() ?? '',
        role: j['role']?.toString() ?? 'worker',
        workspaceId: j['workspace_id']?.toString() ?? '',
        workspaceName: j['workspace_name']?.toString() ?? '',
        areaNameBn: j['area_name_bn']?.toString() ?? '',
        assignedWardNo: (j['assigned_ward_no'] as num?)?.toInt() ?? 1,
        note: j['note']?.toString() ?? '',
        isActive: j['is_active'] == 1 || j['is_active'] == true,
        userId: j['user_id']?.toString(),
        accountName: j['account_name']?.toString(),
        totalSubmissions: (j['total_submissions'] as num?)?.toInt() ?? 0,
      );
}

class ActiveResetModel {
  final String id;
  final String email;
  final String code;
  final String expiresAt;

  ActiveResetModel({
    required this.id,
    required this.email,
    required this.code,
    required this.expiresAt,
  });

  factory ActiveResetModel.fromJson(Map<String, dynamic> j) => ActiveResetModel(
        id: j['id']?.toString() ?? '',
        email: j['email']?.toString() ?? '',
        code: j['code']?.toString() ?? '',
        expiresAt: j['expires_at']?.toString() ?? '',
      );
}

class AreaModel {
  final String id;
  final String nameBn;
  final String nameEn;
  final String type;
  final int wards;
  final double centerLat;
  final double centerLng;
  final int radiusM;
  final int totalBeneficiaries;

  AreaModel({
    required this.id,
    required this.nameBn,
    required this.nameEn,
    required this.type,
    required this.wards,
    required this.centerLat,
    required this.centerLng,
    required this.radiusM,
    this.totalBeneficiaries = 0,
  });

  factory AreaModel.fromJson(Map<String, dynamic> j) => AreaModel(
        id: j['id']?.toString() ?? '',
        nameBn: j['name_bn']?.toString() ?? '',
        nameEn: j['name_en']?.toString() ?? '',
        type: j['type']?.toString() ?? 'union',
        wards: (j['wards'] as num?)?.toInt() ?? 9,
        centerLat: (j['center_lat'] as num?)?.toDouble() ?? 24.5778,
        centerLng: (j['center_lng'] as num?)?.toDouble() ?? 90.3948,
        radiusM: (j['radius_m'] as num?)?.toInt() ?? 4000,
        totalBeneficiaries: (j['total_beneficiaries'] as num?)?.toInt() ?? 0,
      );
}

class WorkerModel {
  final String id;
  final String name;
  final String email;
  final String phone;
  final String role;
  final String assignedAreaId;
  final int assignedWardNo;
  final String areaNameBn;
  final String areaNameEn;
  final double? areaCenterLat;
  final double? areaCenterLng;
  final double? homeLat;
  final double? homeLng;
  final double? lastLat;
  final double? lastLng;
  final String? activeSessionId;
  final int totalSubmissions;
  final double totalWalkedM;

  WorkerModel({
    required this.id,
    required this.name,
    this.email = '',
    this.phone = '',
    this.role = 'worker',
    required this.assignedAreaId,
    required this.assignedWardNo,
    this.areaNameBn = '',
    this.areaNameEn = '',
    this.areaCenterLat,
    this.areaCenterLng,
    this.homeLat,
    this.homeLng,
    this.lastLat,
    this.lastLng,
    this.activeSessionId,
    this.totalSubmissions = 0,
    this.totalWalkedM = 0,
  });

  factory WorkerModel.fromJson(Map<String, dynamic> j) => WorkerModel(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        email: j['email']?.toString() ?? '',
        phone: j['phone']?.toString() ?? '',
        role: j['role']?.toString() ?? 'worker',
        assignedAreaId: j['assigned_area_id']?.toString() ?? 'trishal-pourashava',
        assignedWardNo: (j['assigned_ward_no'] as num?)?.toInt() ?? 1,
        areaNameBn: j['area_name_bn']?.toString() ?? '',
        areaNameEn: j['area_name_en']?.toString() ?? '',
        areaCenterLat: (j['area_center_lat'] as num?)?.toDouble(),
        areaCenterLng: (j['area_center_lng'] as num?)?.toDouble(),
        homeLat: (j['home_lat'] as num?)?.toDouble(),
        homeLng: (j['home_lng'] as num?)?.toDouble(),
        lastLat: (j['last_lat'] as num?)?.toDouble(),
        lastLng: (j['last_lng'] as num?)?.toDouble(),
        activeSessionId: j['active_session_id']?.toString(),
        totalSubmissions: (j['total_submissions'] as num?)?.toInt() ?? 0,
        totalWalkedM: (j['total_walked_m'] as num?)?.toDouble() ?? 0,
      );
}

class SessionModel {
  final String id;
  final String workerId;
  final String workerName;
  final String areaId;
  final String areaNameBn;
  final String areaNameEn;
  final int wardNo;
  final String status;
  final double totalDistanceM;
  final int submissionsCount;
  final double? homeLat;
  final double? homeLng;

  SessionModel({
    required this.id,
    required this.workerId,
    required this.workerName,
    required this.areaId,
    required this.areaNameBn,
    required this.areaNameEn,
    required this.wardNo,
    required this.status,
    required this.totalDistanceM,
    required this.submissionsCount,
    this.homeLat,
    this.homeLng,
  });

  factory SessionModel.fromJson(Map<String, dynamic> j) => SessionModel(
        id: j['id']?.toString() ?? '',
        workerId: j['worker_id']?.toString() ?? '',
        workerName: j['worker_name']?.toString() ?? '',
        areaId: j['area_id']?.toString() ?? '',
        areaNameBn: j['area_name_bn']?.toString() ?? '',
        areaNameEn: j['area_name_en']?.toString() ?? '',
        wardNo: (j['ward_no'] as num?)?.toInt() ?? 1,
        status: j['status']?.toString() ?? 'ended',
        totalDistanceM: (j['total_distance_m'] as num?)?.toDouble() ?? 0,
        submissionsCount: (j['submissions_count'] as num?)?.toInt() ?? 0,
        homeLat: (j['home_lat'] as num?)?.toDouble(),
        homeLng: (j['home_lng'] as num?)?.toDouble(),
      );
}

class LocationPointModel {
  final double lat;
  final double lng;
  final double accuracy;
  final String recordedAt;
  final bool isMockSuspected;

  LocationPointModel({
    required this.lat,
    required this.lng,
    this.accuracy = 10,
    required this.recordedAt,
    this.isMockSuspected = false,
  });

  factory LocationPointModel.fromJson(Map<String, dynamic> j) => LocationPointModel(
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        accuracy: (j['accuracy'] as num?)?.toDouble() ?? 10,
        recordedAt: j['recorded_at']?.toString() ?? '',
        isMockSuspected: (j['is_mock_suspected'] == 1 || j['is_mock_suspected'] == true),
      );
}

class FraudFlagModel {
  final String code;
  final String severity;
  final String titleBn;
  final String detailBn;

  FraudFlagModel({
    required this.code,
    required this.severity,
    required this.titleBn,
    required this.detailBn,
  });

  factory FraudFlagModel.fromJson(Map<String, dynamic> j) => FraudFlagModel(
        code: j['code']?.toString() ?? '',
        severity: j['severity']?.toString() ?? 'medium',
        titleBn: j['title_bn']?.toString() ?? '',
        detailBn: j['detail_bn']?.toString() ?? '',
      );
}

class BeneficiaryModel {
  final String id;
  final String? sessionId;
  final String workerId;
  final String workerName;
  final String areaId;
  final String areaNameBn;
  final String areaNameEn;
  final int wardNo;
  final String fullName;
  final String fatherOrHusband;
  final String paraVillage;
  final String holdingNo;
  final String phone;
  final String nid;
  final String category;
  final String houseType;
  final String govtAidStatus;
  final String govtAidProgram;
  final String govtAidDetail;
  final int priorityScore;
  final String priorityTier;
  final double lat;
  final double lng;
  final double accuracy;
  final int dwellSeconds;
  final int formFillSeconds;
  final int stepsSinceLastEntry;
  final int? distanceFromWorkerHomeM;
  final bool nearWorkerHome;
  final int? photoSubmitDistanceM;
  final String? housePhotoPath;
  final int trustScore;
  final List<FraudFlagModel> fraudFlags;
  final String verificationStatus;
  final bool peerVerified;
  final String adminNote;
  final String createdAt;

  BeneficiaryModel({
    required this.id,
    this.sessionId,
    required this.workerId,
    required this.workerName,
    required this.areaId,
    required this.areaNameBn,
    required this.areaNameEn,
    required this.wardNo,
    required this.fullName,
    required this.fatherOrHusband,
    required this.paraVillage,
    this.holdingNo = '',
    this.phone = '',
    this.nid = '',
    required this.category,
    required this.houseType,
    required this.govtAidStatus,
    this.govtAidProgram = '',
    this.govtAidDetail = '',
    required this.priorityScore,
    required this.priorityTier,
    required this.lat,
    required this.lng,
    required this.accuracy,
    required this.dwellSeconds,
    required this.formFillSeconds,
    required this.stepsSinceLastEntry,
    this.distanceFromWorkerHomeM,
    this.nearWorkerHome = false,
    this.photoSubmitDistanceM,
    this.housePhotoPath,
    required this.trustScore,
    required this.fraudFlags,
    required this.verificationStatus,
    this.peerVerified = false,
    this.adminNote = '',
    required this.createdAt,
  });

  factory BeneficiaryModel.fromJson(Map<String, dynamic> j) => BeneficiaryModel(
        id: j['id']?.toString() ?? '',
        sessionId: j['session_id']?.toString(),
        workerId: j['worker_id']?.toString() ?? '',
        workerName: j['worker_name']?.toString() ?? '',
        areaId: j['area_id']?.toString() ?? '',
        areaNameBn: j['area_name_bn']?.toString() ?? '',
        areaNameEn: j['area_name_en']?.toString() ?? '',
        wardNo: (j['ward_no'] as num?)?.toInt() ?? 1,
        fullName: j['full_name']?.toString() ?? '',
        fatherOrHusband: j['father_or_husband']?.toString() ?? '',
        paraVillage: j['para_village']?.toString() ?? '',
        holdingNo: j['holding_no']?.toString() ?? '',
        phone: j['phone']?.toString() ?? '',
        nid: j['nid']?.toString() ?? '',
        category: j['category']?.toString() ?? '',
        houseType: j['house_type']?.toString() ?? '',
        govtAidStatus: j['govt_aid_status']?.toString() ?? 'never',
        govtAidProgram: j['govt_aid_program']?.toString() ?? '',
        govtAidDetail: j['govt_aid_detail']?.toString() ?? '',
        priorityScore: (j['priority_score'] as num?)?.toInt() ?? 50,
        priorityTier: j['priority_tier']?.toString() ?? 'high',
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        accuracy: (j['accuracy'] as num?)?.toDouble() ?? 12,
        dwellSeconds: (j['dwell_seconds'] as num?)?.toInt() ?? 0,
        formFillSeconds: (j['form_fill_seconds'] as num?)?.toInt() ?? 0,
        stepsSinceLastEntry: (j['steps_since_last_entry'] as num?)?.toInt() ?? 0,
        distanceFromWorkerHomeM: (j['distance_from_worker_home_m'] as num?)?.toInt(),
        nearWorkerHome: j['near_worker_home'] == 1 || j['near_worker_home'] == true,
        photoSubmitDistanceM: (j['photo_submit_distance_m'] as num?)?.toInt(),
        housePhotoPath: j['house_photo_path']?.toString(),
        trustScore: (j['trust_score'] as num?)?.toInt() ?? 100,
        fraudFlags: (j['fraud_flags'] as List<dynamic>? ?? [])
            .map((e) => FraudFlagModel.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
        verificationStatus: j['verification_status']?.toString() ?? 'pending',
        peerVerified: j['peer_verified'] == 1 || j['peer_verified'] == true,
        adminNote: j['admin_note']?.toString() ?? '',
        createdAt: j['created_at']?.toString() ?? '',
      );
}

class StatsModel {
  final int activeWorkers;
  final int totalBeneficiaries;
  final int approved;
  final int pending;
  final int criticalEligible;
  final int flagged;
  final int avgTrustScore;
  final int totalDistanceM;

  StatsModel({
    this.activeWorkers = 0,
    this.totalBeneficiaries = 0,
    this.approved = 0,
    this.pending = 0,
    this.criticalEligible = 0,
    this.flagged = 0,
    this.avgTrustScore = 0,
    this.totalDistanceM = 0,
  });

  factory StatsModel.fromJson(Map<String, dynamic> j) => StatsModel(
        activeWorkers: (j['active_workers'] as num?)?.toInt() ?? 0,
        totalBeneficiaries: (j['total_beneficiaries'] as num?)?.toInt() ?? 0,
        approved: (j['approved'] as num?)?.toInt() ?? 0,
        pending: (j['pending'] as num?)?.toInt() ?? 0,
        criticalEligible: (j['critical_eligible'] as num?)?.toInt() ?? 0,
        flagged: (j['flagged'] as num?)?.toInt() ?? 0,
        avgTrustScore: (j['avg_trust_score'] as num?)?.toInt() ?? 0,
        totalDistanceM: (j['total_distance_m'] as num?)?.toInt() ?? 0,
      );
}
