/*
 * HandRehab wearable firmware
 *
 * Arduino IDE / ESP32 sketch for the intended hackathon prototype:
 *   - FSR/pinch sensor on ADC GPIO 36
 *   - MPU6050 on I2C (SDA 21, SCL 22, address 0x68)
 *   - feedback LED on GPIO 2
 *
 * Serial protocol: 115200 baud, newline-delimited JSON at 20 Hz.
 * The browser sends ASCII '1' to turn the feedback LED on and '0' to turn it off.
 *
 * The pressure value is a relative ADC percentage only. It is not calibrated
 * pinch force or clinical grip strength. MPU pitch/roll are sensor orientation,
 * not independently measured wrist angles.
 */

#include <Wire.h>

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint32_t SAMPLE_INTERVAL_MS = 50;  // 20 Hz

constexpr int PRESSURE_PIN = 36;             // ESP32 ADC1_CH0 / VP
constexpr int LED_PIN = 2;                   // external feedback LED
constexpr bool LED_ACTIVE_HIGH = true;

constexpr int I2C_SDA_PIN = 21;
constexpr int I2C_SCL_PIN = 22;
constexpr uint8_t MPU6050_ADDRESS = 0x68;
constexpr float ADC_MAX = 4095.0f;           // 12-bit ESP32 ADC

uint32_t lastSampleAt = 0;
bool ledOn = false;
bool mpuReady = false;

void setFeedbackLed(bool enabled) {
  ledOn = enabled;
  const bool outputHigh = LED_ACTIVE_HIGH ? enabled : !enabled;
  digitalWrite(LED_PIN, outputHigh ? HIGH : LOW);
}

bool readRegister(uint8_t reg, uint8_t* destination, size_t count) {
  Wire.beginTransmission(MPU6050_ADDRESS);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(static_cast<int>(MPU6050_ADDRESS), static_cast<int>(count), true) != count) return false;
  for (size_t i = 0; i < count; ++i) destination[i] = Wire.read();
  return true;
}

bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU6050_ADDRESS);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission(true) == 0;
}

bool initializeMpu6050() {
  uint8_t identity = 0;
  if (!readRegister(0x75, &identity, 1)) return false;
  // Common MPU6050-compatible WHO_AM_I values.
  if (identity != 0x68 && identity != 0x69 && identity != 0x70 && identity != 0x71 && identity != 0x73) return false;
  if (!writeRegister(0x6B, 0x00)) return false; // wake from sleep
  if (!writeRegister(0x1C, 0x00)) return false; // accelerometer ±2 g
  return true;
}

bool readOrientation(float& pitch, float& roll) {
  uint8_t data[14] = {};
  if (!readRegister(0x3B, data, sizeof(data))) return false;

  const int16_t axRaw = static_cast<int16_t>((data[0] << 8) | data[1]);
  const int16_t ayRaw = static_cast<int16_t>((data[2] << 8) | data[3]);
  const int16_t azRaw = static_cast<int16_t>((data[4] << 8) | data[5]);
  const float ax = static_cast<float>(axRaw);
  const float ay = static_cast<float>(ayRaw);
  const float az = static_cast<float>(azRaw);

  pitch = atan2(ax, sqrt(ay * ay + az * az)) * 180.0f / PI;
  roll = atan2(ay, az) * 180.0f / PI;
  return isfinite(pitch) && isfinite(roll);
}

void readCommands() {
  static String commandBuffer;
  while (Serial.available() > 0) {
    const char incoming = static_cast<char>(Serial.read());

    // The web app sends these single-character commands directly.
    if (incoming == '1') {
      setFeedbackLed(true);
      commandBuffer = "";
    } else if (incoming == '0') {
      setFeedbackLed(false);
      commandBuffer = "";
    } else if (incoming == '\n') {
      commandBuffer.trim();
      // Backwards-compatible text commands for serial-console testing.
      if (commandBuffer == "LED_ON" || commandBuffer == "BUZZ") setFeedbackLed(true);
      if (commandBuffer == "LED_OFF" || commandBuffer == "OFF") setFeedbackLed(false);
      commandBuffer = "";
    } else if (incoming != '\r') {
      commandBuffer += incoming;
      if (commandBuffer.length() > 24) commandBuffer = "";
    }
  }
}

void emitReading() {
  const int pressureRaw = analogRead(PRESSURE_PIN);
  float pitch = 0.0f;
  float roll = 0.0f;
  const bool mpuConnected = mpuReady && readOrientation(pitch, roll);
  if (!mpuConnected) mpuReady = false;

  const float pressurePercent = constrain((static_cast<float>(pressureRaw) / ADC_MAX) * 100.0f, 0.0f, 100.0f);

  Serial.print(F("{\"mpuConnected\":"));
  Serial.print(mpuConnected ? F("true") : F("false"));
  Serial.print(F(",\"pitch\":"));
  if (mpuConnected) Serial.print(pitch, 2); else Serial.print(F("null"));
  Serial.print(F(",\"roll\":"));
  if (mpuConnected) Serial.print(roll, 2); else Serial.print(F("null"));
  Serial.print(F(",\"pressureRaw\":"));
  Serial.print(pressureRaw);
  Serial.print(F(",\"pressurePercent\":"));
  Serial.print(pressurePercent, 2);
  Serial.print(F(",\"led\":"));
  Serial.print(ledOn ? F("true") : F("false"));
  Serial.print(F(",\"timestamp\":"));
  Serial.print(millis());
  Serial.println(F("}"));
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  pinMode(LED_PIN, OUTPUT);
  setFeedbackLed(false);

  analogReadResolution(12);
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  mpuReady = initializeMpu6050();
}

void loop() {
  readCommands();

  const uint32_t now = millis();
  if (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = now;
    if (!mpuReady) mpuReady = initializeMpu6050();
    emitReading();
  }
}
