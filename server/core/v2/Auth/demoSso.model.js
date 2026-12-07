import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  kind: { type: String, required: true, enum: ['transaction', 'code'] },
  digest: { type: String, required: true, unique: true },
  transaction: { type: String, required: true, index: true },
  browser: { type: String, required: true },
  issued: { type: Boolean, default: false },
  credentials: { type: String, select: false },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { versionKey: false });

export default mongoose.model('DemoSsoHandoff', schema);
