import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class AppColors {
  static const Color mist = Color(0xFFEEF0F5);
  static const Color surface = Color(0xFFF6F7FB);
  static const Color pureWhite = Color(0xFFFFFFFF);
  static const Color ink = Color(0xFF1C1C2B);
  static const Color inkSoft = Color(0xFF2B2B3F);
  static const Color sun = Color(0xFFFFD52E);
  static const Color sunSoft = Color(0xFFFFF6CC);
  static const Color ash = Color(0xFF8A8D9F);
  static const Color line = Color(0x141C1C2B);
  static const Color lineStrong = Color(0x261C1C2B);
  static const Color emerald = Color(0xFF16A34A);
  static const Color emeraldSoft = Color(0xFFDCFCE7);
  static const Color danger = Color(0xFFDC2626);
  static const Color dangerSoft = Color(0xFFFEE2E2);
  static const Color navBlue = Color(0xFF2563EB);
  static const Color navBlueSoft = Color(0xFFDBEAFE);
}

class AppTheme {
  static TextStyle geo(
    double size, {
    FontWeight weight = FontWeight.w500,
    Color color = AppColors.ink,
    double letterSpacing = -0.2,
  }) {
    return GoogleFonts.plusJakartaSans(
      fontSize: size,
      fontWeight: weight,
      color: color,
      letterSpacing: letterSpacing,
    );
  }

  static TextStyle bn(
    double size, {
    FontWeight weight = FontWeight.w500,
    Color color = AppColors.ink,
  }) {
    return GoogleFonts.hindSiliguri(
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: 1.32,
    );
  }

  static List<BoxShadow> get cardShadow => const [
        BoxShadow(
          color: Color(0x121C1C2B),
          blurRadius: 24,
          offset: Offset(0, 8),
        ),
        BoxShadow(
          color: Color(0x061C1C2B),
          blurRadius: 4,
          offset: Offset(0, 1),
        ),
      ];

  static List<BoxShadow> get pillShadow => const [
        BoxShadow(
          color: Color(0x2E1C1C2B),
          blurRadius: 22,
          offset: Offset(0, 10),
        ),
      ];

  static ThemeData buildTheme() {
    return ThemeData(
      brightness: Brightness.light,
      scaffoldBackgroundColor: AppColors.mist,
      canvasColor: AppColors.mist,
      primaryColor: AppColors.ink,
      colorScheme: const ColorScheme.light(
        primary: AppColors.ink,
        secondary: AppColors.sun,
        surface: AppColors.pureWhite,
        onPrimary: AppColors.pureWhite,
        onSecondary: AppColors.ink,
        onSurface: AppColors.ink,
      ),
      textTheme: GoogleFonts.hindSiliguriTextTheme(ThemeData.light().textTheme).apply(
        bodyColor: AppColors.ink,
        displayColor: AppColors.ink,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: AppColors.surface,
        isDense: true,
        hintStyle: bn(13, color: AppColors.ash),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: const BorderSide(color: AppColors.line),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: const BorderSide(color: AppColors.line),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: const BorderSide(color: AppColors.ink, width: 1.4),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.ink,
          foregroundColor: AppColors.pureWhite,
          shape: const StadiumBorder(),
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
          textStyle: bn(13, weight: FontWeight.w600, color: AppColors.pureWhite),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: AppColors.ink,
          backgroundColor: AppColors.pureWhite,
          side: const BorderSide(color: AppColors.lineStrong),
          shape: const StadiumBorder(),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          textStyle: bn(12, weight: FontWeight.w600),
        ),
      ),
    );
  }
}

/// Floating minimalist white card matching the light reference UI
class SoftCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? backgroundColor;
  final double radius;

  const SoftCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.backgroundColor,
    this.radius = 24,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: backgroundColor ?? AppColors.pureWhite,
        borderRadius: BorderRadius.circular(radius),
        boxShadow: AppTheme.cardShadow,
      ),
      padding: padding,
      child: child,
    );
  }
}

/// Deep midnight ink rounded-square icon badge (signature motif from reference)
class InkIconTile extends StatelessWidget {
  final IconData icon;
  final double size;
  final double iconSize;
  final Color bg;
  final Color fg;

  const InkIconTile({
    super.key,
    required this.icon,
    this.size = 40,
    this.iconSize = 19,
    this.bg = AppColors.ink,
    this.fg = AppColors.pureWhite,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(14),
        boxShadow: const [
          BoxShadow(
            color: Color(0x221C1C2B),
            blurRadius: 12,
            offset: Offset(0, 4),
          ),
        ],
      ),
      alignment: Alignment.center,
      child: Icon(icon, size: iconSize, color: fg),
    );
  }
}
