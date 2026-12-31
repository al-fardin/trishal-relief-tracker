import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'models.dart';

class LangController extends ChangeNotifier {
  static const _key = 'trishal_flutter_lang';
  String _lang = 'bn';

  String get lang => _lang;
  bool get isBn => _lang == 'bn';

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_key);
    if (saved == 'en' || saved == 'bn') {
      _lang = saved!;
      notifyListeners();
    }
  }

  Future<void> setLang(String next) async {
    if (next != 'bn' && next != 'en') return;
    _lang = next;
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, next);
  }

  String t(String bn, String en) => _lang == 'bn' ? bn : en;

  String areaName(AreaModel? area, {String fallbackBn = '', String fallbackEn = ''}) {
    if (area != null) return isBn ? area.nameBn : area.nameEn;
    return isBn ? fallbackBn : (fallbackEn.isNotEmpty ? fallbackEn : fallbackBn);
  }

  String wardLabel(int ward) => isBn ? 'ওয়ার্ড $ward' : 'Ward $ward';

  String aidLabel(String status) {
    switch (status) {
      case 'transferred':
        return t('আগে পেত · ট্রান্সফার/বাদ', 'Transferred / Dropped');
      case 'stopped':
        return t('আগে পেত · বন্ধ', 'Previously received · Stopped');
      case 'receiving':
        return t('বর্তমানে পাচ্ছে', 'Currently receiving');
      case 'unknown':
        return t('অজানা', 'Unknown');
      default:
        return t('কখনো পায়নি', 'Never received');
    }
  }

  String statusLabel(String status) {
    switch (status) {
      case 'approved':
        return t('অনুমোদিত', 'Approved');
      case 'flagged':
        return t('সন্দেহজনক', 'Flagged');
      case 'rejected':
        return t('বাতিল', 'Rejected');
      default:
        return t('অপেক্ষমাণ', 'Pending');
    }
  }

  String formatDist(num? meters) {
    if (meters == null) return '—';
    if (meters < 1000) return isBn ? '${meters.round()} মি.' : '${meters.round()} m';
    return isBn ? '${(meters / 1000).toStringAsFixed(2)} কি.মি.' : '${(meters / 1000).toStringAsFixed(2)} km';
  }
}
