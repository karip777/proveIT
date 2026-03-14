import { expect } from "chai";
import { ethers } from "hardhat";
import { ProveITRegistry } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

describe("ProveITRegistry", function () {
  let registry: ProveITRegistry;
  let owner: HardhatEthersSigner;
  let submitter: HardhatEthersSigner;
  let unauthorized: HardhatEthersSigner;

  const sampleHash = ethers.keccak256(ethers.toUtf8Bytes("sample-image-data"));
  const sampleManifestHash = ethers.keccak256(ethers.toUtf8Bytes("sample-c2pa-manifest"));
  const captureId = "550e8400-e29b-41d4-a716-446655440000";
  const capturedAt = BigInt(Math.floor(Date.now() / 1000) - 60);

  beforeEach(async function () {
    [owner, submitter, unauthorized] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("ProveITRegistry");
    registry = await Factory.deploy();
    await registry.waitForDeployment();
  });

  // ──────────────────────── Deployment ────────────────────────

  describe("Deployment", function () {
    it("sets the deployer as owner", async function () {
      expect(await registry.owner()).to.equal(owner.address);
    });

    it("authorizes the deployer as a submitter", async function () {
      expect(await registry.authorizedSubmitters(owner.address)).to.be.true;
    });

    it("starts with zero records", async function () {
      expect(await registry.totalRecords()).to.equal(0n);
      expect(await registry.verifiedRecords()).to.equal(0n);
    });
  });

  // ──────────────────────── Access Control ────────────────────

  describe("Access Control", function () {
    it("allows owner to authorize a submitter", async function () {
      await expect(registry.authorizeSubmitter(submitter.address))
        .to.emit(registry, "SubmitterAuthorized")
        .withArgs(submitter.address);
      expect(await registry.authorizedSubmitters(submitter.address)).to.be.true;
    });

    it("allows owner to revoke a submitter", async function () {
      await registry.authorizeSubmitter(submitter.address);
      await expect(registry.revokeSubmitter(submitter.address))
        .to.emit(registry, "SubmitterRevoked")
        .withArgs(submitter.address);
      expect(await registry.authorizedSubmitters(submitter.address)).to.be.false;
    });

    it("prevents non-owner from authorizing submitters", async function () {
      await expect(
        registry.connect(unauthorized).authorizeSubmitter(submitter.address)
      ).to.be.revertedWith("ProveIT: caller is not owner");
    });

    it("prevents authorizing the zero address", async function () {
      await expect(
        registry.authorizeSubmitter(ethers.ZeroAddress)
      ).to.be.revertedWith("ProveIT: zero address");
    });

    it("allows owner to transfer ownership", async function () {
      await expect(registry.transferOwnership(submitter.address))
        .to.emit(registry, "OwnershipTransferred")
        .withArgs(owner.address, submitter.address);
      expect(await registry.owner()).to.equal(submitter.address);
    });

    it("prevents transferring ownership to zero address", async function () {
      await expect(
        registry.transferOwnership(ethers.ZeroAddress)
      ).to.be.revertedWith("ProveIT: new owner is zero address");
    });
  });

  // ──────────────────────── Single Registration ───────────────

  describe("registerCapture", function () {
    it("registers a capture and emits event", async function () {
      const tx = registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      await expect(tx).to.emit(registry, "CaptureRegistered");
      expect(await registry.totalRecords()).to.equal(1n);
      expect(await registry.verifiedRecords()).to.equal(1n);
    });

    it("stores the correct record data", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      const record = await registry.getRecord(sampleHash);
      expect(record.c2paManifestHash).to.equal(sampleManifestHash);
      expect(record.submitter).to.equal(owner.address);
      expect(record.capturedAt).to.equal(capturedAt);
      expect(record.verified).to.be.true;
      expect(record.captureId).to.equal(captureId);
      expect(record.devicePlatform).to.equal("ios");
    });

    it("maps captureId to content hash", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      expect(await registry.captureIdToHash(captureId)).to.equal(sampleHash);
    });

    it("allows enumeration via hashByIndex", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      expect(await registry.getHashAtIndex(0)).to.equal(sampleHash);
    });

    it("rejects empty content hash", async function () {
      await expect(
        registry.registerCapture(
          ethers.ZeroHash, sampleManifestHash, capturedAt, true, captureId, "ios"
        )
      ).to.be.revertedWith("ProveIT: empty content hash");
    });

    it("rejects empty captureId", async function () {
      await expect(
        registry.registerCapture(
          sampleHash, sampleManifestHash, capturedAt, true, "", "ios"
        )
      ).to.be.revertedWith("ProveIT: empty capture ID");
    });

    it("rejects duplicate content hash", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      await expect(
        registry.registerCapture(
          sampleHash, sampleManifestHash, capturedAt, true, "different-id", "ios"
        )
      ).to.be.revertedWith("ProveIT: already registered");
    });

    it("rejects duplicate captureId with different hash", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      const differentHash = ethers.keccak256(ethers.toUtf8Bytes("different-data"));
      await expect(
        registry.registerCapture(
          differentHash, sampleManifestHash, capturedAt, true, captureId, "ios"
        )
      ).to.be.revertedWith("ProveIT: captureId already used");
    });

    it("rejects calls from unauthorized addresses", async function () {
      await expect(
        registry.connect(unauthorized).registerCapture(
          sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
        )
      ).to.be.revertedWith("ProveIT: caller is not authorized");
    });

    it("allows an authorized (non-owner) submitter to register", async function () {
      await registry.authorizeSubmitter(submitter.address);
      await registry.connect(submitter).registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
      expect(await registry.totalRecords()).to.equal(1n);
    });

    it("correctly tracks unverified captures", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, false, captureId, "ios"
      );
      expect(await registry.totalRecords()).to.equal(1n);
      expect(await registry.verifiedRecords()).to.equal(0n);
    });
  });

  // ──────────────────────── Batch Registration ────────────────

  describe("registerCaptureBatch", function () {
    function makeSub(index: number, verified = true) {
      return {
        contentHash: ethers.keccak256(ethers.toUtf8Bytes(`image-${index}`)),
        c2paManifestHash: ethers.keccak256(ethers.toUtf8Bytes(`manifest-${index}`)),
        capturedAt,
        verified,
        captureId: `capture-${index}`,
        devicePlatform: "ios",
      };
    }

    it("registers a batch of captures", async function () {
      const subs = [makeSub(1), makeSub(2), makeSub(3)];
      await registry.registerCaptureBatch(subs);
      expect(await registry.totalRecords()).to.equal(3n);
      expect(await registry.verifiedRecords()).to.equal(3n);
    });

    it("skips duplicates in the same batch by content hash", async function () {
      const sub = makeSub(1);
      await registry.registerCapture(
        sub.contentHash, sub.c2paManifestHash, capturedAt, true, sub.captureId, "ios"
      );
      const subs = [sub, makeSub(2)];
      await registry.registerCaptureBatch(subs);
      expect(await registry.totalRecords()).to.equal(2n);
    });

    it("skips entries where captureId is already used", async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, "capture-1", "ios"
      );
      const newHash = ethers.keccak256(ethers.toUtf8Bytes("different-image"));
      const subs = [
        {
          contentHash: newHash,
          c2paManifestHash: sampleManifestHash,
          capturedAt,
          verified: true,
          captureId: "capture-1",
          devicePlatform: "ios",
        },
        makeSub(2),
      ];
      await registry.registerCaptureBatch(subs);
      // First sub skipped (captureId already used), second registered
      expect(await registry.totalRecords()).to.equal(2n);
    });

    it("rejects empty batch", async function () {
      await expect(registry.registerCaptureBatch([])).to.be.revertedWith(
        "ProveIT: empty batch"
      );
    });

    it("rejects batch larger than 50", async function () {
      const subs = Array.from({ length: 51 }, (_, i) => makeSub(i));
      await expect(registry.registerCaptureBatch(subs)).to.be.revertedWith(
        "ProveIT: batch too large"
      );
    });

    it("rejects batch entry with empty content hash", async function () {
      const subs = [{ ...makeSub(1), contentHash: ethers.ZeroHash }];
      await expect(registry.registerCaptureBatch(subs)).to.be.revertedWith(
        "ProveIT: empty content hash"
      );
    });

    it("rejects batch entry with empty captureId", async function () {
      const subs = [{ ...makeSub(1), captureId: "" }];
      await expect(registry.registerCaptureBatch(subs)).to.be.revertedWith(
        "ProveIT: empty capture ID"
      );
    });

    it("rejects calls from unauthorized addresses", async function () {
      await expect(
        registry.connect(unauthorized).registerCaptureBatch([makeSub(1)])
      ).to.be.revertedWith("ProveIT: caller is not authorized");
    });

    it("correctly tracks mixed verified/unverified counts", async function () {
      const subs = [makeSub(1, true), makeSub(2, false), makeSub(3, true)];
      await registry.registerCaptureBatch(subs);
      expect(await registry.totalRecords()).to.equal(3n);
      expect(await registry.verifiedRecords()).to.equal(2n);
    });
  });

  // ──────────────────────── Verification Update ───────────────

  describe("updateVerification", function () {
    beforeEach(async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, false, captureId, "ios"
      );
    });

    it("updates verification status from false to true", async function () {
      await expect(registry.updateVerification(sampleHash, true))
        .to.emit(registry, "CaptureVerificationUpdated")
        .withArgs(sampleHash, true);
      expect(await registry.verifiedRecords()).to.equal(1n);
    });

    it("updates verification status from true to false", async function () {
      await registry.updateVerification(sampleHash, true);
      expect(await registry.verifiedRecords()).to.equal(1n);
      await registry.updateVerification(sampleHash, false);
      expect(await registry.verifiedRecords()).to.equal(0n);
    });

    it("handles idempotent updates without changing stats", async function () {
      await registry.updateVerification(sampleHash, false);
      expect(await registry.verifiedRecords()).to.equal(0n);
    });

    it("rejects updates for unregistered hashes", async function () {
      const unknownHash = ethers.keccak256(ethers.toUtf8Bytes("unknown"));
      await expect(
        registry.updateVerification(unknownHash, true)
      ).to.be.revertedWith("ProveIT: not registered");
    });
  });

  // ──────────────────────── View Functions ────────────────────

  describe("View Functions", function () {
    beforeEach(async function () {
      await registry.registerCapture(
        sampleHash, sampleManifestHash, capturedAt, true, captureId, "ios"
      );
    });

    describe("isRegistered", function () {
      it("returns true for registered hash", async function () {
        const [exists, verified] = await registry.isRegistered(sampleHash);
        expect(exists).to.be.true;
        expect(verified).to.be.true;
      });

      it("returns false for unregistered hash", async function () {
        const unknownHash = ethers.keccak256(ethers.toUtf8Bytes("unknown"));
        const [exists, verified] = await registry.isRegistered(unknownHash);
        expect(exists).to.be.false;
        expect(verified).to.be.false;
      });
    });

    describe("getRecord", function () {
      it("returns full record for registered hash", async function () {
        const record = await registry.getRecord(sampleHash);
        expect(record.captureId).to.equal(captureId);
        expect(record.devicePlatform).to.equal("ios");
      });

      it("reverts for unregistered hash", async function () {
        const unknownHash = ethers.keccak256(ethers.toUtf8Bytes("unknown"));
        await expect(registry.getRecord(unknownHash)).to.be.revertedWith(
          "ProveIT: not registered"
        );
      });
    });

    describe("getRecordByCaptureId", function () {
      it("returns record by captureId", async function () {
        const record = await registry.getRecordByCaptureId(captureId);
        expect(record.contentHash).to.equal(sampleHash);
      });

      it("reverts for unknown captureId", async function () {
        await expect(
          registry.getRecordByCaptureId("nonexistent")
        ).to.be.revertedWith("ProveIT: capture ID not found");
      });
    });

    describe("verifyCapture", function () {
      it("returns valid for a matching verified capture", async function () {
        const [valid, reason] = await registry.verifyCapture(sampleHash, captureId, 0);
        expect(valid).to.be.true;
        expect(reason).to.equal("");
      });

      it("returns invalid for unregistered hash", async function () {
        const unknownHash = ethers.keccak256(ethers.toUtf8Bytes("unknown"));
        const [valid, reason] = await registry.verifyCapture(unknownHash, captureId, 0);
        expect(valid).to.be.false;
        expect(reason).to.equal("Not registered on blockchain");
      });

      it("returns invalid for unverified capture", async function () {
        const hash2 = ethers.keccak256(ethers.toUtf8Bytes("unverified"));
        await registry.registerCapture(
          hash2, sampleManifestHash, capturedAt, false, "unverified-id", "ios"
        );
        const [valid, reason] = await registry.verifyCapture(hash2, "unverified-id", 0);
        expect(valid).to.be.false;
        expect(reason).to.equal("Failed ProveIT verification");
      });

      it("returns invalid for captureId mismatch", async function () {
        const [valid, reason] = await registry.verifyCapture(sampleHash, "wrong-id", 0);
        expect(valid).to.be.false;
        expect(reason).to.equal("Capture ID mismatch");
      });

      it("returns invalid when capture exceeds maxAge", async function () {
        const [valid, reason] = await registry.verifyCapture(sampleHash, captureId, 1);
        expect(valid).to.be.false;
        expect(reason).to.equal("Capture too old");
      });

      it("returns valid when maxAge is 0 (no limit)", async function () {
        const [valid] = await registry.verifyCapture(sampleHash, captureId, 0);
        expect(valid).to.be.true;
      });
    });

    describe("getHashAtIndex", function () {
      it("returns hash at valid index", async function () {
        expect(await registry.getHashAtIndex(0)).to.equal(sampleHash);
      });

      it("reverts for out-of-bounds index", async function () {
        await expect(registry.getHashAtIndex(1)).to.be.revertedWith(
          "ProveIT: index out of bounds"
        );
      });
    });

    describe("stats", function () {
      it("getTotalRecords returns correct count", async function () {
        expect(await registry.getTotalRecords()).to.equal(1n);
      });

      it("getVerifiedRecords returns correct count", async function () {
        expect(await registry.getVerifiedRecords()).to.equal(1n);
      });
    });
  });
});
