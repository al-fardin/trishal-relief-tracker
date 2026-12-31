import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

class AppColors {
  static const Color obsidian = Color(0xFF0A0A0A);
  static const Color carbon = Color(0xFF121212);
  static const Color graphite = Color(0xFF191919);
  static const Color signal = Color(0xFFE86A17);
  static const Color white = Color(0xFFF2F2F2);
  static const Color pureWhite = Color(0xFFFFFFFF);
  static const Color muted = Color(0xFF8E8E8E);
  static const Color hairline = Color(0x22FFFFFF);
  static const Color borderStrong = Color(0x45FFFFFF);
}

class AppTheme {
  static TextStyle geo(
    double size, {
    FontWeight weight = FontWeight.w400,
    Color color = AppColors.white,
    double letterSpacing = -0.3,
  }) {
    return GoogleFonts.spaceGrotesk(
      fontSize: size,
      fontWeight: weight,
      color: color,
      letterSpacing: letterSpacing,
    );
  }

  static TextStyle bn(
    double size, {
    FontWeight weight = FontWeight.w400,
    Color color = AppColors.white,
  }) {
    return GoogleFonts.notoSerifBengali(
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: 1.35,
    );
  }

  static ThemeData buildTheme() {
    return ThemeData(
      brightness: Brightness.dark,
      scaffoldBackgroundColor: AppColors.obsidian,
      canvasColor: AppColors.obsidian,
      primaryColor: AppColors.signal,
      colorScheme: const ColorScheme.dark(
        primary: AppColors.signal,
        secondary: AppColors.pureWhite,
        surface: AppColors.carbon,
      ),
      textTheme: GoogleFonts.notoSerifBengaliTextTheme(ThemeData.dark().textTheme).apply(
        bodyColor: AppColors.white,
        displayColor: AppColors.white,
      ),
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: AppColors.obsidian,
        isDense: true,
        contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.zero,
          borderSide: BorderSide(color: AppColors.hairline),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.zero,
          borderSide: BorderSide(color: AppColors.hairline),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.zero,
          borderSide: BorderSide(color: AppColors.signal),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: AppColors.pureWhite,
          foregroundColor: AppColors.obsidian,
          shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: AppColors.white,
          side: const BorderSide(color: AppColors.hairline),
          shape: const RoundedRectangleBorder(borderRadius: BorderRadius.zero),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        ),
      ),
    );
  }
}

/// Editorial signature card with burnt-orange L-brackets (top-left & bottom-right)
class BracketCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? backgroundColor;

  const BracketCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(12),
    this.backgroundColor,
  });

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      foregroundPainter: _BracketPainter(),
      child: Container(
        decoration: BoxDecoration(
          color: backgroundColor ?? AppColors.carbon,
          border: Border.all(color: AppColors.hairline, width: 1),
        ),
        padding: padding,
        child: child,
      ),
    );
  }
}

class _BracketPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = AppColors.signal
      ..strokeWidth = 1.6
      ..style = PaintingStyle.stroke;

    const len = 10.0;
    // Top-left L
    canvas.drawLine(Offset.zero, const Offset(len, 0), paint);
    canvas.drawLine(Offset.zero, const Offset(0, len), paint);
    // Bottom-right L
    canvas.drawLine(Offset(size.width, size.height), Offset(size.width - len, size.height), paint);
    canvas.drawLine(Offset(size.width, size.height), Offset(size.width, size.height - len), paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
