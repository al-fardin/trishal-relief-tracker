// Geospatial, Observational Priority Scoring & 7-Layer Collector Integrity Anti-Fraud Engine

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Computes transparent 0-100 Priority/Eligibility Score purely from observable household conditions
 * and Government Aid history — no paperwork/NID required.
 */
export function computePriorityScore({
  house_type = 'কাঁচা ঘর',
  earner_status = 'day_laborer',
  category = 'দিনমজুর',
  land_status = 'homestead_only',
  govt_aid_status = 'never',
  monthly_income = 5000,
  family_members = 4
}) {
  let score = 10;

  // 1. House Condition (max +25)
  if (house_type.includes('ঝুপড়ি') || house_type.includes('ভাঙা')) score += 25;
  else if (house_type.includes('জীর্ণ') || house_type.includes('কাঁচা')) score += 18;
  else if (house_type.includes('আধাপাকা')) score += 8;
  else score += 0;

  // 2. Earning Member Status (max +25)
  if (earner_status === 'none') score += 25;
  else if (earner_status === 'day_laborer') score += 18;
  else if (earner_status === 'irregular') score += 12;
  else score += 3;

  // 3. Vulnerability Category (max +20)
  if (category.includes('বিধবা') || category.includes('প্রতিবন্ধী') || category.includes('এতিম')) score += 20;
  else if (category.includes('বয়স্ক') || category.includes('অতি দরিদ্র')) score += 17;
  else score += 10;

  // 4. Land / Asset Status (max +10)
  if (land_status === 'landless') score += 10;
  else if (land_status === 'homestead_only') score += 6;
  else score += 0;

  // 5. Government Aid History (max +15 / -12 if already receiving!)
  if (govt_aid_status === 'transferred') score += 15; // Dropped/hijacked — urgent attention!
  else if (govt_aid_status === 'stopped') score += 13; // Previously eligible, now cut off
  else if (govt_aid_status === 'never') score += 10; // Never received any govt support
  else if (govt_aid_status === 'receiving') score -= 12; // Already receiving govt aid

  // 6. Per-capita monthly income adjustment (optional bonus if provided)
  const members = Math.max(1, Number(family_members) || 4);
  const perCapita = (Number(monthly_income) || 0) / members;
  if (monthly_income > 0 && perCapita < 1500) score += 5;

  score = Math.max(0, Math.min(100, Math.round(score)));
  const priority_tier = score >= 75 ? 'critical' : score >= 50 ? 'high' : 'moderate';
  return { priority_score: score, priority_tier };
}

/**
 * 7-Layer Collector Honesty & Presence Verification Engine
 */
export function evaluateSubmissionTrust({
  submission,
  worker,
  area,
  sessionPoints = [],
  recentWorkerSubmissions = [],
  duplicateNidRecord = null,
  duplicatePhoneRecord = null
}) {
  const flags = [];
  let score = 100;

  const {
    lat,
    lng,
    accuracy = 15,
    dwell_seconds = 0,
    form_fill_seconds = 0,
    steps_since_last_entry = null,
    motion_checked = false,
    photo_lat = null,
    photo_lng = null,
    photo_captured_at = null,
    collector_declaration = 1,
    house_photo_path,
    source = 'gps'
  } = submission;

  // Layer 1: Assigned Union/Pourashava Geofence
  const distFromAreaCenter = area
    ? Math.round(haversineMeters(lat, lng, area.center_lat, area.center_lng))
    : 0;
  const withinAssignedArea = area ? distFromAreaCenter <= area.radius_m : true;

  if (!withinAssignedArea) {
    flags.push({
      code: 'OUTSIDE_ASSIGNED_AREA',
      severity: 'high',
      title_bn: 'নির্ধারিত এলাকার বাইরে থেকে সাবমিট',
      detail_bn: `নির্ধারিত ${area.name_bn}-এর কেন্দ্র থেকে ${(distFromAreaCenter / 1000).toFixed(2)} কি.মি. দূরে (সীমা ${(area.radius_m / 1000).toFixed(1)} কি.মি.)`
    });
    score -= 35;
  }

  // Layer 2: Worker's Own Registered Home Coordinates
  let distFromWorkerHome = null;
  let nearWorkerHome = false;
  if (worker && worker.home_lat != null && worker.home_lng != null) {
    distFromWorkerHome = Math.round(haversineMeters(lat, lng, worker.home_lat, worker.home_lng));
    if (distFromWorkerHome <= 45) {
      nearWorkerHome = true;
      flags.push({
        code: 'NEAR_WORKER_HOME',
        severity: 'high',
        title_bn: 'কর্মীর নিজের বাসার কাছ থেকে সাবমিট',
        detail_bn: `কর্মীর রেজিস্টার্ড বাসা থেকে মাত্র ${distFromWorkerHome} মিটার দূর থেকে এন্ট্রি দেওয়া হয়েছে।`
      });
      score -= 35;
    }
  }

  // Layer 3: Cluster / Tea-Stall Same-Spot Multiple Submissions Check
  let nearbySubmissionsCount = 0;
  for (const prev of recentWorkerSubmissions) {
    const d = haversineMeters(lat, lng, prev.lat, prev.lng);
    if (d <= 18) nearbySubmissionsCount++;
  }
  if (nearbySubmissionsCount >= 2) {
    flags.push({
      code: 'CLUSTER_SUBMISSION',
      severity: 'high',
      title_bn: 'একই স্থানে বসে একাধিক এন্ট্রি (ক্লাস্টার)',
      detail_bn: `১৮ মিটারের মধ্যে সাম্প্রতিক সময়ে আরও ${nearbySubmissionsCount}টি ফর্ম সাবমিট করা হয়েছে।`
    });
    score -= 30;
  } else if (nearbySubmissionsCount === 1) {
    flags.push({
      code: 'NEARBY_DUPLICATE_SPOT',
      severity: 'medium',
      title_bn: 'আগের বাড়ির খুব কাছাকাছি সাবমিট',
      detail_bn: `একই লোকেশনের ১৮ মিটারের মধ্যে আরেকটি এন্ট্রি আছে (যৌথ পরিবার না হলে যাচাই করুন)।`
    });
    score -= 10;
  }

  // Layer 4: Pathway Continuity & Teleportation Speed Check
  let approachDistanceM = 0;
  let maxJumpSpeedKmh = 0;
  if (sessionPoints.length >= 2) {
    for (let i = 1; i < sessionPoints.length; i++) {
      const p1 = sessionPoints[i - 1];
      const p2 = sessionPoints[i];
      const segDist = haversineMeters(p1.lat, p1.lng, p2.lat, p2.lng);
      approachDistanceM += segDist;
      const dtSec = Math.max(1, (new Date(p2.recorded_at) - new Date(p1.recorded_at)) / 1000);
      const speedKmh = (segDist / dtSec) * 3.6;
      if (speedKmh > maxJumpSpeedKmh) maxJumpSpeedKmh = speedKmh;
    }

    const lastPt = sessionPoints[sessionPoints.length - 1];
    const distFromLastTrack = haversineMeters(lastPt.lat, lastPt.lng, lat, lng);
    if (distFromLastTrack > 150) {
      flags.push({
        code: 'PATHWAY_DISCONTINUITY',
        severity: 'high',
        title_bn: 'পাথওয়ের সাথে লোকেশন মিলছে না',
        detail_bn: `সর্বশেষ রেকর্ড করা রাস্তা থেকে ${Math.round(distFromLastTrack)} মিটার দূরে হঠাৎ সাবমিট করা হয়েছে।`
      });
      score -= 25;
    }

    if (maxJumpSpeedKmh > 85) {
      flags.push({
        code: 'TELEPORT_SPEED_DETECTED',
        severity: 'high',
        title_bn: 'অস্বাভাবিক দ্রুত গতির জাম্প (Fake GPS সন্দেহ)',
        detail_bn: `দুটি লোকেশন পয়েন্টের মাঝে গতি ${Math.round(maxJumpSpeedKmh)} কি.মি./ঘণ্টা শনাক্ত হয়েছে।`
      });
      score -= 30;
    }
  } else {
    flags.push({
      code: 'NO_ACTIVE_PATHWAY',
      severity: 'medium',
      title_bn: 'পর্যাপ্ত হাঁটার পাথওয়ে রেকর্ড নেই',
      detail_bn: 'এই সেশনে বাড়ি পর্যন্ত হেঁটে আসার পর্যাপ্ত GPS ট্র্যাক পয়েন্ট পাওয়া যায়নি।'
    });
    score -= 18;
  }

  // Layer 5: Dwell Time & Form Completion Speed Check
  if (dwell_seconds < 10) {
    flags.push({
      code: 'LOW_DWELL_TIME',
      severity: 'low',
      title_bn: 'বাড়িতে অবস্থানকাল খুবই কম',
      detail_bn: `এই স্থানে মাত্র ${Math.round(dwell_seconds)} সেকেন্ড অবস্থান করে ফর্ম সাবমিট করা হয়েছে।`
    });
    score -= 8;
  }
  if (form_fill_seconds > 0 && form_fill_seconds < 12) {
    flags.push({
      code: 'FAST_FORM_SUBMIT',
      severity: 'medium',
      title_bn: 'অস্বাভাবিক দ্রুত ফর্ম পূরণ',
      detail_bn: `মাত্র ${Math.round(form_fill_seconds)} সেকেন্ডে ফর্ম পূরণ করা হয়েছে (কপি-পেস্ট বা তাড়াহুড়ো এন্ট্রি হতে পারে)।`
    });
    score -= 12;
  }

  // Layer 6: Live Photo-to-Submit GPS & Time Lock (Catches taking photos earlier and filling fake data later!)
  let photoSubmitDistanceM = null;
  if (house_photo_path && typeof photo_lat === 'number' && typeof photo_lng === 'number') {
    photoSubmitDistanceM = Math.round(haversineMeters(photo_lat, photo_lng, lat, lng));
    if (photoSubmitDistanceM > 55) {
      flags.push({
        code: 'PHOTO_LOCATION_MISMATCH',
        severity: 'high',
        title_bn: 'ছবি তোলার স্থান ও ফর্ম সাবমিটের স্থান আলাদা!',
        detail_bn: `ঘরের ছবি তোলার জায়গা থেকে ${photoSubmitDistanceM} মিটার দূরে গিয়ে ফর্ম সাবমিট করা হয়েছে।`
      });
      score -= 30;
    }
    if (photo_captured_at) {
      const ageMins = (Date.now() - new Date(photo_captured_at).getTime()) / 60_000;
      if (ageMins > 20) {
        flags.push({
          code: 'STALE_PHOTO_TIME',
          severity: 'medium',
          title_bn: 'অনেক আগের তোলা ছবি ব্যবহার করা হয়েছে',
          detail_bn: `ছবিটি সাবমিটের ${Math.round(ageMins)} মিনিট আগে তোলা হয়েছিল।`
        });
        score -= 15;
      }
    }
  } else if (!house_photo_path) {
    flags.push({
      code: 'MISSING_HOUSE_PHOTO',
      severity: 'medium',
      title_bn: 'বাড়ির লাইভ ছবি সংযুক্ত নেই',
      detail_bn: 'জিও-ট্যাগ করা বাড়ির বাইরের ছবি ছাড়া ঘরের প্রকৃত অবস্থা যাচাই কঠিন।'
    });
    score -= 15;
  }

  // Layer 7: Motion/Step Consistency Check (Catches Fake GPS while phone sits still on a table!)
  if (motion_checked && approachDistanceM >= 45 && (steps_since_last_entry ?? 0) === 0) {
    flags.push({
      code: 'GPS_MOVED_WITHOUT_MOTION',
      severity: 'high',
      title_bn: 'GPS নড়েছে কিন্তু হাঁটার কোনো পদক্ষেপ (Motion) নেই!',
      detail_bn: `${Math.round(approachDistanceM)} মিটার দূরত্ব দেখালেও ফোনের মোশন সেন্সরে ০টি পদক্ষেপ রেকর্ড হয়েছে (Fake GPS সন্দেহ)।`
    });
    score -= 28;
  }

  // GPS Accuracy Check
  if (accuracy > 60) {
    flags.push({
      code: 'LOW_GPS_ACCURACY',
      severity: 'medium',
      title_bn: 'GPS একুরেসি দুর্বল',
      detail_bn: `লোকেশন এরর ±${Math.round(accuracy)} মিটার — স্যাটেলাইট ম্যাপে অবস্থান মিলিয়ে দেখুন।`
    });
    score -= 12;
  }

  // Collector Non-Relative On-Site Declaration
  if (!collector_declaration) {
    flags.push({
      code: 'MISSING_DECLARATION',
      severity: 'medium',
      title_bn: 'সরেজমিন ও নিরপেক্ষতা অঙ্গীকার নেই',
      detail_bn: 'তথ্য সংগ্রহকারী সরেজমিন পরিদর্শন ও আত্মীয়-নন অঙ্গীকারে টিক দেননি।'
    });
    score -= 12;
  }

  // Optional NID / Phone Duplicate Checks (only checked when villager voluntarily provided them)
  if (duplicateNidRecord) {
    flags.push({
      code: 'DUPLICATE_NID',
      severity: 'high',
      title_bn: 'ডুপ্লিকেট এনআইডি (NID) শনাক্ত',
      detail_bn: `এই NID (${submission.nid}) ইতিমধ্যেই "${duplicateNidRecord.full_name}" নামে নিবন্ধিত আছে।`
    });
    score -= 35;
  }
  if (duplicatePhoneRecord) {
    flags.push({
      code: 'DUPLICATE_PHONE',
      severity: 'medium',
      title_bn: 'একই মোবাইল নম্বরে একাধিক এন্ট্রি',
      detail_bn: `এই নম্বর (${submission.phone}) ইতিমধ্যেই "${duplicatePhoneRecord.full_name}" নামে আছে।`
    });
    score -= 15;
  }

  // Transparent test simulator info badge
  if (source === 'simulated') {
    flags.push({
      code: 'SIMULATED_GPS_TEST',
      severity: 'info',
      title_bn: 'সিমুলেটর মোডে টেস্ট সাবমিশন',
      detail_bn: 'এটি লোকাল টেস্টিংয়ের জন্য GPS সিমুলেটর ব্যবহার করে পাঠানো হয়েছে।'
    });
  }

  score = Math.max(0, Math.min(100, score));
  const hasHighRisk = flags.some((f) => f.severity === 'high');
  const verification_status = hasHighRisk || score < 65 ? 'flagged' : 'pending';

  return {
    trust_score: score,
    verification_status,
    flags,
    metrics: {
      distance_from_area_center_m: distFromAreaCenter,
      within_assigned_area: withinAssignedArea ? 1 : 0,
      distance_from_worker_home_m: distFromWorkerHome,
      near_worker_home: nearWorkerHome ? 1 : 0,
      nearby_submissions_count: nearbySubmissionsCount,
      approach_distance_m: Math.round(approachDistanceM),
      max_jump_speed_kmh: Math.round(maxJumpSpeedKmh),
      photo_submit_distance_m: photoSubmitDistanceM
    }
  };
}
