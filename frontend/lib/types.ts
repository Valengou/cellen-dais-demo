export interface Detection {
  bbox:    [number, number, number, number]; // normalised [x1, y1, x2, y2]
  label:   string;
  labelId: number;
  score:   number;
}

export interface DetectionResponse {
  bboxes:      number[][];
  labels:      string[];
  label_ids:   number[];
  scores:      number[];
  class_names: string[];
  input_res:   number;
  error?:      string;
}

export type LoadingStage =
  | 'idle'
  | 'reading'
  | 'uploading'
  | 'cold_start'
  | 'detecting'
  | 'done'
  | 'error';

// Neutral palette — one distinct hue per class, not neon
export const CLASS_COLORS: Record<string, string> = {
  pedestrian:     '#C0392B',
  car:            '#27AE60',
  truck:          '#E67E22',
  dump_truck:     '#8E44AD',
  excavator:      '#2980B9',
  backhoe_loader: '#16A085',
  wheel_loader:   '#D4AC0D',
  heavy_machinery:'#7F8C8D',
};
