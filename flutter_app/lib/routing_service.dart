import 'dart:convert';
import 'dart:math';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';

enum TravelMode { driving, foot, bike }

class RouteResult {
  final List<LatLng> points;
  final double distanceMeters;
  final double durationSeconds;
  final TravelMode mode;
  final String source; // 'osrm' | 'fallback'

  const RouteResult({
    required this.points,
    required this.distanceMeters,
    required this.durationSeconds,
    required this.mode,
    required this.source,
  });
}

class RoutingService {
  static double haversineMeters(LatLng a, LatLng b) {
    const r = 6371000.0;
    final dLat = (b.latitude - a.latitude) * pi / 180.0;
    final dLng = (b.longitude - a.longitude) * pi / 180.0;
    final lat1 = a.latitude * pi / 180.0;
    final lat2 = b.latitude * pi / 180.0;
    final s = sin(dLat / 2) * sin(dLat / 2) +
        cos(lat1) * cos(lat2) * sin(dLng / 2) * sin(dLng / 2);
    return 2 * r * atan2(sqrt(s), sqrt(1 - s));
  }

  static Future<RouteResult> fetchNavigationRoute(
    LatLng origin,
    LatLng destination,
    TravelMode mode,
  ) async {
    final coords =
        '${origin.longitude.toStringAsFixed(6)},${origin.latitude.toStringAsFixed(6)};${destination.longitude.toStringAsFixed(6)},${destination.latitude.toStringAsFixed(6)}';

    final endpoints = switch (mode) {
      TravelMode.driving => [
          'https://routing.openstreetmap.de/routed-car/route/v1/driving/$coords?overview=full&geometries=geojson',
          'https://router.project-osrm.org/route/v1/driving/$coords?overview=full&geometries=geojson',
        ],
      TravelMode.foot => [
          'https://routing.openstreetmap.de/routed-foot/route/v1/foot/$coords?overview=full&geometries=geojson',
          'https://router.project-osrm.org/route/v1/foot/$coords?overview=full&geometries=geojson',
        ],
      TravelMode.bike => [
          'https://routing.openstreetmap.de/routed-bike/route/v1/bicycle/$coords?overview=full&geometries=geojson',
          'https://router.project-osrm.org/route/v1/cycling/$coords?overview=full&geometries=geojson',
        ],
    };

    for (final url in endpoints) {
      try {
        final res = await http.get(Uri.parse(url)).timeout(const Duration(seconds: 7));
        if (res.statusCode != 200) continue;
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final routes = data['routes'] as List<dynamic>?;
        if (routes == null || routes.isEmpty) continue;
        final route = Map<String, dynamic>.from(routes.first as Map);
        final geom = route['geometry'] as Map<String, dynamic>?;
        final rawCoords = geom?['coordinates'] as List<dynamic>? ?? [];
        if (rawCoords.length < 2) continue;

        final pts = rawCoords
            .map((c) => LatLng((c[1] as num).toDouble(), (c[0] as num).toDouble()))
            .toList();
        final distM = (route['distance'] as num?)?.toDouble() ?? haversineMeters(origin, destination);
        var durS = (route['duration'] as num?)?.toDouble() ?? 0;

        // Guarantee sensible ETA for walking/bike if secondary router aliases driving duration
        if (mode == TravelMode.foot) {
          final walkMin = distM / 1.25;
          if (durS < walkMin * 0.55) durS = walkMin;
        } else if (mode == TravelMode.bike) {
          final bikeMin = distM / 3.9;
          if (durS < bikeMin * 0.55) durS = bikeMin;
        }

        return RouteResult(
          points: pts,
          distanceMeters: distM,
          durationSeconds: durS,
          mode: mode,
          source: 'osrm',
        );
      } catch (_) {
        continue;
      }
    }

    // Graceful offline straight-line fallback
    final distM = haversineMeters(origin, destination);
    final speedMps = switch (mode) {
      TravelMode.driving => 8.9,
      TravelMode.bike => 3.9,
      TravelMode.foot => 1.25,
    };
    return RouteResult(
      points: [origin, destination],
      distanceMeters: distM,
      durationSeconds: max(30, distM / speedMps),
      mode: mode,
      source: 'fallback',
    );
  }

  static String formatEta(double seconds, bool isBn) {
    final mins = max(1, (seconds / 60).round());
    if (mins < 60) {
      return isBn ? '$mins মিনিট' : '$mins min';
    }
    final h = mins ~/ 60;
    final rem = mins % 60;
    return isBn
        ? '$h ঘণ্টা${rem > 0 ? ' $rem মি.' : ''}'
        : '${h}h${rem > 0 ? ' ${rem}m' : ''}';
  }
}
