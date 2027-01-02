import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class AppColors {
  static const Color mist = Color(0xFFF4F3EF); // Warm alabaster stone canvas
  static const Color surface = Color(0xFFF7F6F2); // Soft paper recessed field
  static const Color pureWhite = Color(0xFFFFFFFF);
  static const Color ink = Color(0xFF14161F); // Deep carbon ink
  static const Color inkSoft = Color(0xFF242736);
  static const Color sun = Color(0xFFE9B424); // Restrained warm amber-gold
  static const Color sunSoft = Color(0xFFFDF6DF);
  static const Color ash = Color(0xFF6E7280);
  static const Color line = Color(0x1314161F);
  static const Color lineStrong = Color(0x2414161F);
  static const Color emerald = Color(0xFF1F7A54);
  static const Color emeraldSoft = Color(0xFFF0F9F4);
  static const Color danger = Color(0xFFB42318);
  static const Color dangerSoft = Color(0xFFFDF2F2);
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
          color: Color(0x0B14161F),
          blurRadius: 16,
          offset: Offset(0, 3),
        ),
        BoxShadow(
          color: Color(0x0614161F),
          blurRadius: 2,
          offset: Offset(0, 1),
        ),
      ];

  static List<BoxShadow> get pillShadow => const [
        BoxShadow(
          color: Color(0x3614161F),
          blurRadius: 24,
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
        hintStyle: bn(13, color: const Color(0xFF9A9DA8)),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: AppColors.line),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: AppColors.line),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: AppColors.ink, width: 1.3),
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

/// Handcrafted paper-surface elevated card with hairline border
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
    this.radius = 22,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: backgroundColor ?? AppColors.pureWhite,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: AppColors.line, width: 1),
        boxShadow: AppTheme.cardShadow,
      ),
      padding: padding,
      child: child,
    );
  }
}

/// Refined carbon-ink rounded-square icon tile
class InkIconTile extends StatelessWidget {
  final IconData icon;
  final double size;
  final double iconSize;
  final Color bg;
  final Color fg;

  const InkIconTile({
    super.key,
    required this.icon,
    this.size = 38,
    this.iconSize = 18,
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
        borderRadius: BorderRadius.circular(13),
      ),
      alignment: Alignment.center,
      child: Icon(icon, size: iconSize, color: fg),
    );
  }
}
