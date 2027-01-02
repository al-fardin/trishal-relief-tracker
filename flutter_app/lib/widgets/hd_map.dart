import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart' hide Path;
import 'package:url_launcher/url_launcher.dart';
import '../i18n.dart';
import '../models.dart';
import '../routing_service.dart';
import '../theme.dart';

class HdTrishalMap extends StatefulWidget {
  final LangController lang;
  final MapController controller;
  final LatLng initialCenter;
  final double initialZoom;
  final List<LatLng> pathway;
  final List<BeneficiaryModel> beneficiaries;
  final List<WorkerModel> workers;
  final BeneficiaryModel? selectedBeneficiary;
  final ValueChanged<BeneficiaryModel>? onSelectBeneficiary;
  final LatLng? workerHome;

  // Visit live navigation props
  final BeneficiaryModel? visitTarget;
  final TravelMode travelMode;
  final RouteResult? visitRoute;
  final bool loadingRoute;
  final LatLng? adminPos;
  final List<LatLng> adminTrail;
  final ValueChanged<TravelMode>? onChangeTravelMode;
  final VoidCallback? onStopVisit;
  final VoidCallback? onSimulateAdvance;

  const HdTrishalMap({
    super.key,
    required this.lang,
    required this.controller,
    required this.initialCenter,
    this.initialZoom = 16,
    this.pathway = const [],
    this.beneficiaries = const [],
    this.workers = const [],
    this.selectedBeneficiary,
    this.onSelectBeneficiary,
    this.workerHome,
    this.visitTarget,
    this.travelMode = TravelMode.driving,
    this.visitRoute,
    this.loadingRoute = false,
    this.adminPos,
    this.adminTrail = const [],
    this.onChangeTravelMode,
    this.onStopVisit,
    this.onSimulateAdvance,
  });

  @override
  State<HdTrishalMap> createState() => _HdTrishalMapState();
}

class _HdTrishalMapState extends State<HdTrishalMap> {
  String _style = 'hybrid'; // hybrid | roads | sat

  String get _tileUrl {
    final lyrs = _style == 'hybrid' ? 'y' : (_style == 'roads' ? 'm' : 's');
    final hl = widget.lang.isBn ? 'bn' : 'en';
    return 'https://mt{s}.google.com/vt/lyrs=$lyrs&hl=$hl&scale=2&x={x}&y={y}&z={z}';
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lang;
    final visiting = widget.visitTarget != null;

    return Container(
      decoration: BoxDecoration(
        color: AppColors.pureWhite,
        borderRadius: BorderRadius.circular(24),
        boxShadow: AppTheme.cardShadow,
      ),
      clipBehavior: Clip.antiAlias,
      child: Stack(
        children: [
          FlutterMap(
            mapController: widget.controller,
            options: MapOptions(
              initialCenter: widget.initialCenter,
              initialZoom: widget.initialZoom,
              minZoom: 10,
              maxZoom: 23,
            ),
            children: [
              TileLayer(
                key: ValueKey('$_style-${l.lang}'),
                urlTemplate: _tileUrl,
                subdomains: const ['0', '1', '2', '3'],
                maxNativeZoom: 21,
                maxZoom: 23,
                userAgentPackageName: 'bd.trishal.trishal_survey',
              ),

              // Worker home anti-fraud 45m zone
              if (widget.workerHome != null)
                CircleLayer(
                  circles: [
                    CircleMarker(
                      point: widget.workerHome!,
                      radius: 45,
                      useRadiusInMeter: true,
                      color: AppColors.danger.withValues(alpha: 0.14),
                      borderColor: AppColors.danger,
                      borderStrokeWidth: 1.5,
                    ),
                  ],
                ),

              // Worker recorded pathway polyline
              if (widget.pathway.length >= 2)
                PolylineLayer(
                  polylines: [
                    Polyline(points: widget.pathway, strokeWidth: 6.5, color: AppColors.ink),
                    Polyline(points: widget.pathway, strokeWidth: 3.4, color: AppColors.sun),
                  ],
                ),

              // Google-Maps-Style Visit Navigation Route (Remaining + Covered Admin Trail)
              if (visiting && widget.visitRoute != null && widget.visitRoute!.points.length >= 2)
                PolylineLayer(
                  polylines: [
                    // Outer white halo for crisp satellite readability
                    Polyline(
                      points: widget.visitRoute!.points,
                      strokeWidth: widget.travelMode == TravelMode.foot ? 8.5 : 9.0,
                      color: AppColors.pureWhite.withValues(alpha: 0.92),
                    ),
                    // Primary Google-Maps blue route line (solid for car/bus, dotted for walking, dashed for bike)
                    Polyline(
                      points: widget.visitRoute!.points,
                      strokeWidth: widget.travelMode == TravelMode.foot ? 5.2 : 5.5,
                      color: AppColors.navBlue,
                      pattern: switch (widget.travelMode) {
                        TravelMode.foot => const StrokePattern.dotted(spacingFactor: 1.8),
                        TravelMode.bike => StrokePattern.dashed(segments: const [10, 6]),
                        TravelMode.driving => const StrokePattern.solid(),
                      },
                    ),
                  ],
                ),

              // Admin Covered Pathway Trail while moving toward location
              if (visiting && widget.adminTrail.length >= 2)
                PolylineLayer(
                  polylines: [
                    Polyline(points: widget.adminTrail, strokeWidth: 7.0, color: AppColors.ink),
                    Polyline(points: widget.adminTrail, strokeWidth: 3.6, color: AppColors.sun),
                  ],
                ),

              // Markers: Worker Home, Beneficiary Teardrop Location Pins, Live Workers, Admin Live Blue Dot
              MarkerLayer(
                markers: [
                  if (widget.workerHome != null)
                    Marker(
                      point: widget.workerHome!,
                      width: 28,
                      height: 28,
                      child: Container(
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: AppColors.ink,
                          borderRadius: BorderRadius.circular(9),
                          border: Border.all(color: AppColors.sun, width: 2),
                        ),
                        child: Text('H', style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.sun)),
                      ),
                    ),

                  // Beautiful Teardrop Location Pins for every submitted form location
                  ...widget.beneficiaries.map((b) {
                    final isSelected = widget.selectedBeneficiary?.id == b.id || widget.visitTarget?.id == b.id;
                    final isFlagged = b.verificationStatus == 'flagged';
                    final isApproved = b.verificationStatus == 'approved';
                    final pinColor = isSelected
                        ? AppColors.sun
                        : (isFlagged
                            ? AppColors.danger
                            : (isApproved ? AppColors.emerald : AppColors.ink));
                    final dotColor = isSelected ? AppColors.ink : AppColors.pureWhite;

                    return Marker(
                      point: LatLng(b.lat, b.lng),
                      width: isSelected ? 46 : 38,
                      height: isSelected ? 52 : 44,
                      alignment: Alignment.topCenter,
                      child: GestureDetector(
                        onTap: () => widget.onSelectBeneficiary?.call(b),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: isSelected ? 34 : 28,
                              height: isSelected ? 34 : 28,
                              decoration: BoxDecoration(
                                color: pinColor,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: isSelected ? AppColors.ink : AppColors.pureWhite,
                                  width: isSelected ? 2.6 : 2.2,
                                ),
                                boxShadow: const [
                                  BoxShadow(color: Color(0x451C1C2B), blurRadius: 8, offset: Offset(0, 3)),
                                ],
                              ),
                              alignment: Alignment.center,
                              child: Icon(
                                isFlagged
                                    ? Icons.priority_high_rounded
                                    : (isApproved ? Icons.check_rounded : Icons.location_on_rounded),
                                size: isSelected ? 18 : 15,
                                color: dotColor,
                              ),
                            ),
                            CustomPaint(
                              size: const Size(12, 8),
                              painter: _PinPointerPainter(color: isSelected ? AppColors.ink : pinColor),
                            ),
                          ],
                        ),
                      ),
                    );
                  }),

                  // Live field workers
                  ...widget.workers.where((w) => w.lastLat != null && w.lastLng != null).map((w) {
                    final isLive = w.activeSessionId != null && w.activeSessionId!.isNotEmpty;
                    return Marker(
                      point: LatLng(w.lastLat!, w.lastLng!),
                      width: 24,
                      height: 24,
                      child: Container(
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: isLive ? AppColors.sun : AppColors.ash,
                          border: Border.all(color: AppColors.ink, width: 2.2),
                          boxShadow: isLive
                              ? [BoxShadow(color: AppColors.sun.withValues(alpha: 0.7), blurRadius: 10, spreadRadius: 2)]
                              : null,
                        ),
                      ),
                    );
                  }),

                  // Admin Live Blue Navigation Dot (Google-Maps style)
                  if (visiting && widget.adminPos != null)
                    Marker(
                      point: widget.adminPos!,
                      width: 28,
                      height: 28,
                      child: Container(
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: AppColors.navBlue,
                          border: Border.all(color: AppColors.pureWhite, width: 3),
                          boxShadow: [
                            BoxShadow(color: AppColors.navBlue.withValues(alpha: 0.45), blurRadius: 12, spreadRadius: 4),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),

          // 3-Way HD Map Switcher + Recenter (top-right)
          Positioned(
            top: 10,
            right: 10,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: AppColors.pureWhite.withValues(alpha: 0.96),
                    borderRadius: BorderRadius.circular(99),
                    boxShadow: AppTheme.cardShadow,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _styleBtn('hybrid', l.t('হাইব্রিড', 'Hybrid')),
                      _styleBtn('roads', l.t('রোড', 'Roads')),
                      _styleBtn('sat', l.t('ছাদ', 'Sat')),
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                InkWell(
                  onTap: () {
                    final target = widget.adminPos ?? widget.initialCenter;
                    widget.controller.move(target, 18);
                  },
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: AppColors.pureWhite.withValues(alpha: 0.96),
                      borderRadius: BorderRadius.circular(12),
                      boxShadow: AppTheme.cardShadow,
                    ),
                    child: const Icon(Icons.my_location_rounded, size: 17, color: AppColors.ink),
                  ),
                ),
              ],
            ),
          ),

          // Zoom +/- Pill Controls (top-left when visiting, bottom-left normally)
          Positioned(
            top: visiting ? 10 : null,
            bottom: visiting ? null : 12,
            left: 10,
            child: Container(
              decoration: BoxDecoration(
                color: AppColors.pureWhite.withValues(alpha: 0.96),
                borderRadius: BorderRadius.circular(16),
                boxShadow: AppTheme.cardShadow,
              ),
              child: Column(
                children: [
                  _zoomBtn(Icons.add_rounded, () {
                    final next = (widget.controller.camera.zoom + 1).clamp(10.0, 23.0);
                    widget.controller.move(widget.controller.camera.center, next);
                  }),
                  Container(width: 20, height: 1, color: AppColors.line),
                  _zoomBtn(Icons.remove_rounded, () {
                    final next = (widget.controller.camera.zoom - 1).clamp(10.0, 23.0);
                    widget.controller.move(widget.controller.camera.center, next);
                  }),
                ],
              ),
            ),
          ),

          // Floating Google-Maps-Style Live Visit Navigation HUD (bottom)
          if (visiting)
            Positioned(
              left: 10,
              right: 10,
              bottom: 10,
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.ink.withValues(alpha: 0.96),
                  borderRadius: BorderRadius.circular(22),
                  boxShadow: AppTheme.pillShadow,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Container(
                          width: 34,
                          height: 34,
                          decoration: BoxDecoration(
                            color: AppColors.sun,
                            borderRadius: BorderRadius.circular(11),
                          ),
                          child: const Icon(Icons.navigation_rounded, size: 18, color: AppColors.ink),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                widget.visitTarget!.fullName,
                                overflow: TextOverflow.ellipsis,
                                style: AppTheme.bn(13, weight: FontWeight.w700, color: AppColors.pureWhite),
                              ),
                              Text(
                                widget.loadingRoute
                                    ? l.t('রাস্তা খুঁজছে...', 'Finding route...')
                                    : widget.visitRoute != null
                                        ? '${l.formatDist(widget.visitRoute!.distanceMeters)} · ${RoutingService.formatEta(widget.visitRoute!.durationSeconds, l.isBn)}'
                                        : l.t('লাইভ পাথওয়ে চালু', 'Live pathway active'),
                                style: AppTheme.geo(11, weight: FontWeight.w600, color: AppColors.sun),
                              ),
                            ],
                          ),
                        ),
                        if (widget.onSimulateAdvance != null) ...[
                          InkWell(
                            onTap: widget.onSimulateAdvance,
                            borderRadius: BorderRadius.circular(99),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              decoration: BoxDecoration(
                                color: AppColors.inkSoft,
                                borderRadius: BorderRadius.circular(99),
                              ),
                              child: Text(l.t('এগোন →', 'Step →'), style: AppTheme.bn(10.5, weight: FontWeight.w700, color: AppColors.sun)),
                            ),
                          ),
                          const SizedBox(width: 6),
                        ],
                        InkWell(
                          onTap: () {
                            final t = widget.visitTarget!;
                            final gMode = switch (widget.travelMode) {
                              TravelMode.foot => 'walking',
                              TravelMode.bike => 'bicycling',
                              TravelMode.driving => 'driving',
                            };
                            launchUrl(
                              Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${t.lat},${t.lng}&travelmode=$gMode'),
                              mode: LaunchMode.externalApplication,
                            );
                          },
                          borderRadius: BorderRadius.circular(10),
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: AppColors.inkSoft,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: const Icon(Icons.open_in_new_rounded, size: 15, color: AppColors.pureWhite),
                          ),
                        ),
                        const SizedBox(width: 6),
                        InkWell(
                          onTap: widget.onStopVisit,
                          borderRadius: BorderRadius.circular(10),
                          child: Container(
                            padding: const EdgeInsets.all(6),
                            decoration: BoxDecoration(
                              color: AppColors.danger,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: const Icon(Icons.close_rounded, size: 15, color: AppColors.pureWhite),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Expanded(
                          child: _modeChip(
                            icon: Icons.directions_car_rounded,
                            label: l.t('গাড়ি / বাস', 'Car / Bus'),
                            active: widget.travelMode == TravelMode.driving,
                            onTap: () => widget.onChangeTravelMode?.call(TravelMode.driving),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: _modeChip(
                            icon: Icons.directions_walk_rounded,
                            label: l.t('হেঁটে', 'Walk'),
                            active: widget.travelMode == TravelMode.foot,
                            onTap: () => widget.onChangeTravelMode?.call(TravelMode.foot),
                          ),
                        ),
                        const SizedBox(width: 6),
                        Expanded(
                          child: _modeChip(
                            icon: Icons.pedal_bike_rounded,
                            label: l.t('বাইক', 'Bike'),
                            active: widget.travelMode == TravelMode.bike,
                            onTap: () => widget.onChangeTravelMode?.call(TravelMode.bike),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _modeChip({
    required IconData icon,
    required String label,
    required bool active,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 8),
        decoration: BoxDecoration(
          color: active ? AppColors.sun : AppColors.inkSoft,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 14, color: active ? AppColors.ink : AppColors.pureWhite),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                label,
                overflow: TextOverflow.ellipsis,
                style: AppTheme.bn(11, weight: FontWeight.w700, color: active ? AppColors.ink : AppColors.pureWhite),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _styleBtn(String id, String label) {
    final active = _style == id;
    return InkWell(
      onTap: () => setState(() => _style = id),
      borderRadius: BorderRadius.circular(99),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: active ? AppColors.ink : Colors.transparent,
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(
          label,
          style: AppTheme.bn(
            10.5,
            weight: active ? FontWeight.w700 : FontWeight.w500,
            color: active ? AppColors.pureWhite : AppColors.ash,
          ),
        ),
      ),
    );
  }

  Widget _zoomBtn(IconData icon, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: SizedBox(
        width: 34,
        height: 34,
        child: Icon(icon, size: 18, color: AppColors.ink),
      ),
    );
  }
}

class _PinPointerPainter extends CustomPainter {
  final Color color;
  const _PinPointerPainter({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()
      ..moveTo(0, 0)
      ..lineTo(size.width / 2, size.height)
      ..lineTo(size.width, 0)
      ..close();
    canvas.drawPath(path, Paint()..color = color);
  }

  @override
  bool shouldRepaint(covariant _PinPointerPainter oldDelegate) => oldDelegate.color != color;
}
