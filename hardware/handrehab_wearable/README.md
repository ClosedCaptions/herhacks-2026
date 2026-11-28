# HandRehab wearable

This sketch is the firmware counterpart to the Web Serial integration in
`app/src/hardware/useArduinoWearable.ts`.

## Wiring assumptions

- Arduino UNO board
- Pinch FSR/pressure sensor analog output → `A0`, with the sensor's
  resistor divider and ground connected as required by the sensor circuit
- MPU6050 `SDA` → `A4`, `SCL` → `A5`, `VCC`/`GND` connected correctly
- Feedback LED uses the UNO built-in LED on pin `13`; if your external LED is
  wired elsewhere, change `LED_PIN` in the sketch and use a current-limiting
  resistor
- MPU6050 address: `0x68`

If your wiring uses different pins, edit the constants at the top of the `.ino`
file before flashing. The UNO's analog readings are 10-bit (`0–1023`); the
website displays them as a relative percentage.

## Arduino IDE

1. Open `handrehab_wearable.ino` in Arduino IDE.
2. Select **Arduino Uno** and the port shown by your board.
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
