Pod::Spec.new do |s|
  s.name           = 'FramelineVision'
  s.version        = '0.1.0'
  s.summary        = 'FrameLine on-device pose detection and scene embedding'
  s.description    = 'Uses Apple Vision for 33-point pose. Scene embedding uses Core ML when a converted MobileCLIP model is present, otherwise falls back so templates can still be chosen manually.'
  s.author         = 'FrameLine'
  s.homepage       = 'https://github.com/zhuyongl/frameline'
  s.license        = { :type => 'Apache-2.0' }
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Vision', 'CoreML', 'UIKit', 'ImageIO', 'CoreGraphics', 'Accelerate'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
