# HandRehab wearable

This sketch is the firmware counterpart to the Web Serial integration in
`app/src/hardware/useArduinoWearable.ts`.

## Wiring assumptions

- ESP32 board
- Pinch FSR/pressure sensor analog output → GPIO 36 (`VP`), with the sensor's
  resistor divider and ground connected as required by the sensor circuit
- MPU6050 `SDA` → GPIO 21, `SCL` → GPIO 22, `VCC`/`GND` connected correctly
- Feedback LED (with a current-limiting resistor) → GPIO 2
- MPU6050 address: `0x68`

If your board uses different pins, edit the constants at the top of the `.ino`
file before flashing.

## Arduino IDE

1. Open `handrehab_wearable.ino` in Arduino IDE.
2. Select the correct ESP32 board and `/dev/cu.usbserial-130` (or the port shown
   by your board).
3. Upload at the normal Arduino IDE upload settings.
4. Close Arduino IDE Serial Monitor before clicking **Connect wearable** in the
   website; only one application can own the serial port.
5. In the website, choose **Arduino USB** and connect the wearable.

The board emits one JSON object per line at 115200 baud. The website sends `1`
when a confidently tracked tendon-gliding pose is incorrect and `0` when the
pose is correct, tracking is lost, the exercise is paused, or the exercise ends.

Pressure is a relative ADC percentage and is intentionally not presented as
clinical pinch force. MPU pitch/roll are orientation measurements, not wrist
joint angles.
