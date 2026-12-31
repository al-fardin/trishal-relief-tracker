import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../i18n.dart';
import '../models.dart';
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
  final LatLng? currentPosition;
  final double? currentAccuracy;
  final bool isTracking;
  final LatLng? workerHome;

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
    this.currentPosition,
    this.currentAccuracy,
    this.isTracking = false,
    this.workerHome,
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

    return Container(
      decoration: BoxDecoration(
        color: AppColors.obsidian,
        border: Border.all(color: AppColors.hairline),
      ),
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
                      color: AppColors.signal.withValues(alpha: 0.14),
                      borderColor: AppColors.signal,
                      borderStrokeWidth: 1.5,
                    ),
                  ],
                ),

              // Pathway polyline
              if (widget.pathway.length >= 2)
                PolylineLayer(
                  polylines: [
                    Polyline(points: widget.pathway, strokeWidth: 6, color: AppColors.obsidian),
                    Polyline(points: widget.pathway, strokeWidth: 3.2, color: AppColors.signal),
                  ],
                ),

              // Beneficiary house pins & live workers
              MarkerLayer(
                markers: [
                  if (widget.workerHome != null)
                    Marker(
                      point: widget.workerHome!,
                      width: 24,
                      height: 24,
                      child: Container(
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: AppColors.obsidian,
                          border: Border.all(color: AppColors.signal, width: 1.5),
                        ),
                        child: Text('H', style: AppTheme.geo(11, weight: FontWeight.w700, color: AppColors.signal)),
                      ),
                    ),
                  ...widget.beneficiaries.map((b) {
                    final isSelected = widget.selectedBeneficiary?.id == b.id;
                    final isFlagged = b.verificationStatus == 'flagged';
                    final isApproved = b.verificationStatus == 'approved';
                    final bg = isFlagged
                        ? AppColors.signal
                        : (isApproved ? AppColors.pureWhite : const Color(0xFFD4D4D4));
                    final fg = isFlagged ? AppColors.pureWhite : AppColors.obsidian;
                    final glyph = isFlagged ? '!' : (isApproved ? '✓' : '·');

                    return Marker(
                      point: LatLng(b.lat, b.lng),
                      width: isSelected ? 30 : 24,
                      height: isSelected ? 30 : 24,
                      child: GestureDetector(
                        onTap: () => widget.onSelectBeneficiary?.call(b),
                        child: Transform.rotate(
                          angle: 0.785398, // 45 deg diamond
                          child: Container(
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: bg,
                              border: Border.all(
                                color: isSelected ? AppColors.signal : AppColors.pureWhite,
                                width: isSelected ? 2.5 : 1.8,
                              ),
                            ),
                            child: Transform.rotate(
                              angle: -0.785398,
                              child: Text(glyph, style: AppTheme.geo(11, weight: FontWeight.w700, color: fg)),
                            ),
                          ),
                        ),
                      ),
                    );
                  }),
                  ...widget.workers.where((w) => w.lastLat != null && w.lastLng != null).map((w) {
                    final isLive = w.activeSessionId != null && w.activeSessionId!.isNotEmpty;
                    return Marker(
                      point: LatLng(w.lastLat!, w.lastLng!),
                      width: 24,
                      height: 24,
                      child: Container(
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: isLive ? AppColors.signal : const Color(0xFF262626),
                          border: Border.all(color: AppColors.pureWhite, width: 2.2),
                          boxShadow: isLive
                              ? [BoxShadow(color: AppColors.signal.withValues(alpha: 0.65), blurRadius: 10, spreadRadius: 2)]
                              : null,
                        ),
                      ),
                    );
                  }),
                  if (widget.currentPosition != null)
                    Marker(
                      point: widget.currentPosition!,
                      width: 24,
                      height: 24,
                      child: Container(
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: widget.isTracking ? AppColors.signal : AppColors.pureWhite,
                          border: Border.all(color: AppColors.pureWhite, width: 2.5),
                          boxShadow: [
                            BoxShadow(color: AppColors.signal.withValues(alpha: 0.7), blurRadius: 10, spreadRadius: 2),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),

          // Live GPS Coordinate Pill (top-left)
          if (widget.currentPosition != null)
            Positioned(
              top: 8,
              left: 8,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: AppColors.obsidian.withValues(alpha: 0.9),
                  border: Border.all(color: AppColors.borderStrong),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: widget.isTracking ? AppColors.signal : AppColors.muted,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      '${widget.currentPosition!.latitude.toStringAsFixed(5)}, ${widget.currentPosition!.longitude.toStringAsFixed(5)} · ±${(widget.currentAccuracy ?? 10).round()}m',
                      style: AppTheme.geo(10, color: AppColors.white),
                    ),
                  ],
                ),
              ),
            ),

          // 3-Way HD Map Switcher + Recenter (top-right)
          Positioned(
            top: 8,
            right: 8,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  decoration: BoxDecoration(
                    color: AppColors.obsidian.withValues(alpha: 0.92),
                    border: Border.all(color: AppColors.borderStrong),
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
                const SizedBox(width: 4),
                InkWell(
                  onTap: () {
                    final target = widget.currentPosition ?? widget.initialCenter;
                    widget.controller.move(target, 18);
                  },
                  child: Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: AppColors.obsidian.withValues(alpha: 0.92),
                      border: Border.all(color: AppColors.borderStrong),
                    ),
                    child: const Icon(Icons.my_location, size: 15, color: AppColors.white),
                  ),
                ),
              ],
            ),
          ),

          // Zoom +/- Controls (bottom-left)
          Positioned(
            bottom: 8,
            left: 8,
            child: Column(
              children: [
                _zoomBtn('+', () {
                  final next = (widget.controller.camera.zoom + 1).clamp(10.0, 23.0);
                  widget.controller.move(widget.controller.camera.center, next);
                }),
                _zoomBtn('−', () {
                  final next = (widget.controller.camera.zoom - 1).clamp(10.0, 23.0);
                  widget.controller.move(widget.controller.camera.center, next);
                }),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _styleBtn(String id, String label) {
    final active = _style == id;
    return InkWell(
      onTap: () => setState(() => _style = id),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
        color: active ? AppColors.pureWhite : Colors.transparent,
        child: Text(
          label,
          style: TextStyle(
            fontSize: 10,
            fontWeight: active ? FontWeight.w700 : FontWeight.w400,
            color: active ? AppColors.obsidian : AppColors.white,
          ),
        ),
      ),
    );
  }

  Widget _zoomBtn(String symbol, VoidCallback onTap) {
    return InkWell(
      onTap: onTap,
      child: Container(
        width: 30,
        height: 30,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: AppColors.obsidian.withValues(alpha: 0.92),
          border: Border.all(color: AppColors.borderStrong),
        ),
        child: Text(symbol, style: AppTheme.geo(16, weight: FontWeight.w600, color: AppColors.white)),
      ),
    );
  }
}
