enum MineCordPerformanceMode {
  performance(
    'Performance',
    'Minimal effects and lower pet animation rate.',
    80,
  ),
  balanced('Balanced', 'Default effects with lighter pet animation.', 33),
  quality('Quality', 'Full effects and smoother pet animation.', 17);

  const MineCordPerformanceMode(this.label, this.description, this.petFrameMs);
  final String label, description;
  final int petFrameMs;

  static MineCordPerformanceMode parse(String input) =>
      values.where((mode) => mode.name == input.trim()).firstOrNull ?? balanced;

  Duration? petFrameInterval({
    required bool foreground,
    required bool reducedMotion,
    required bool animatedPose,
    required bool enabled,
  }) => foreground && !reducedMotion && animatedPose && enabled
      ? Duration(milliseconds: petFrameMs)
      : null;
}
