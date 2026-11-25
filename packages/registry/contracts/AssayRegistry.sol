// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title AssayRegistry
/// @notice Records that a publisher vouches for the source of a deployed contract.
/// @dev Every sensitive action needs an ML-DSA-87 signature from the signer's registered,
/// possession-proven key, checked on chain by the QoreChain PQC precompiles. A stolen classical
/// key cannot produce one. The registry does not recompile anything: anyone can re-run the
/// verification from the published bundle whose hash is stored here.
contract AssayRegistry {
    /// @dev pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    /// @dev pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    bytes4 internal constant PQC_VERIFY_SELECTOR = 0xf52bde0a;
    bytes4 internal constant PQC_KEY_STATUS_SELECTOR = 0x850dfe51;

    uint8 internal constant ALGORITHM_ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
    uint256 internal constant ML_DSA_87_SIGNATURE_BYTES = 4627;

    /// @dev QoreSign message signing v1 prefix. pqcVerify checks exactly the bytes it is given,
    /// so the contract rebuilds the prefix itself.
    bytes internal constant SIGN_PREFIX = "qorechain-msg-v1|qorechain-diana|";

    bytes32 public constant ATTEST_TYPEHASH = keccak256(
        "AssayAttest(uint256 chainId,address registry,address target,bytes32 runtimeCodeHash,bytes32 sourceHash,uint8 matchType,address publisher,uint256 nonce,uint256 deadline)"
    );
    bytes32 public constant REVOKE_TYPEHASH =
        keccak256("AssayRevoke(uint256 chainId,address registry,address target,address publisher,uint256 nonce,uint256 deadline)");
    bytes32 public constant SET_VERIFIER_TYPEHASH = keccak256(
        "AssaySetVerifier(uint256 chainId,address registry,address who,bool allowed,address owner,uint256 nonce,uint256 deadline)"
    );

    uint8 public constant MATCH_PARTIAL = 1;
    uint8 public constant MATCH_EXACT = 2;

    struct Attestation {
        bytes32 runtimeCodeHash;
        bytes32 sourceHash;
        bytes32 publisherKeyHash;
        address publisher;
        uint64 attestedAt;
        uint8 matchType;
        bool revoked;
    }

    enum Status {
        None,
        Active,
        Revoked,
        CodeChanged
    }

    address public immutable owner;

    mapping(address target => mapping(address publisher => Attestation)) private _attestations;
    mapping(address target => address[]) private _publishers;
    mapping(address signer => uint256) public nonces;
    mapping(address account => bool) public verifiers;

    event Attested(
        address indexed target,
        address indexed publisher,
        bytes32 runtimeCodeHash,
        bytes32 sourceHash,
        uint8 matchType,
        bytes32 publisherKeyHash,
        uint256 nonce
    );
    event Revoked(address indexed target, address indexed publisher, uint256 nonce);
    event VerifierSet(address indexed who, bool allowed, uint256 nonce);

    error ZeroAddress();
    error NotVerifier(address caller);
    error Expired(uint256 deadline);
    error NoCode(address target);
    error InvalidMatchType(uint8 matchType);
    error EmptySourceHash();
    error BadSignatureLength(uint256 length);
    error PrecompileInactive(address precompile);
    error KeyNotRegistered(address signer);
    error WrongAlgorithm(uint8 algorithmId);
    error PossessionNotProven(address signer);
    error BadPublicKeyLength(uint256 length);
    error InvalidSignature();
    error NotAttested(address target, address publisher);
    error AlreadyRevoked(address target, address publisher);

    constructor(address owner_, address firstVerifier) {
        if (owner_ == address(0) || firstVerifier == address(0)) revert ZeroAddress();
        owner = owner_;
        verifiers[firstVerifier] = true;
        emit VerifierSet(firstVerifier, true, 0);
    }

    /// @notice Records a publisher's signed attestation for the code now at `target`.
    /// @dev Only a verifier account may submit. The publisher signs off line.
    function attest(
        address target,
        bytes32 sourceHash,
        uint8 matchType,
        address publisher,
        uint256 deadline,
        bytes calldata pqSignature
    ) external {
        if (!verifiers[msg.sender]) revert NotVerifier(msg.sender);
        if (block.timestamp > deadline) revert Expired(deadline);
        if (publisher == address(0)) revert ZeroAddress();
        if (target.code.length == 0) revert NoCode(target);
        if (matchType != MATCH_PARTIAL && matchType != MATCH_EXACT) revert InvalidMatchType(matchType);
        if (sourceHash == bytes32(0)) revert EmptySourceHash();

        bytes32 codeHash = target.codehash;
        uint256 nonce = nonces[publisher];
        bytes32 digest = hashAttest(target, codeHash, sourceHash, matchType, publisher, nonce, deadline);
        bytes32 keyHash = _requireSignature(publisher, digest, pqSignature);

        nonces[publisher] = nonce + 1;
        if (_attestations[target][publisher].publisher == address(0)) _publishers[target].push(publisher);
        _attestations[target][publisher] = Attestation({
            runtimeCodeHash: codeHash,
            sourceHash: sourceHash,
            publisherKeyHash: keyHash,
            publisher: publisher,
            attestedAt: uint64(block.timestamp),
            matchType: matchType,
            revoked: false
        });
        emit Attested(target, publisher, codeHash, sourceHash, matchType, keyHash, nonce);
    }

    /// @notice Withdraws an attestation. Anyone may relay the publisher's signature.
    function revoke(address target, address publisher, uint256 deadline, bytes calldata pqSignature) external {
        if (block.timestamp > deadline) revert Expired(deadline);
        Attestation storage a = _attestations[target][publisher];
        if (a.publisher == address(0)) revert NotAttested(target, publisher);
        if (a.revoked) revert AlreadyRevoked(target, publisher);

        uint256 nonce = nonces[publisher];
        _requireSignature(publisher, hashRevoke(target, publisher, nonce, deadline), pqSignature);

        nonces[publisher] = nonce + 1;
        a.revoked = true;
        emit Revoked(target, publisher, nonce);
    }

    /// @notice Adds or removes a verifier. Anyone may relay the owner's signature.
    function setVerifier(address who, bool allowed, uint256 deadline, bytes calldata ownerPqSignature) external {
        if (block.timestamp > deadline) revert Expired(deadline);
        if (who == address(0)) revert ZeroAddress();

        uint256 nonce = nonces[owner];
        _requireSignature(owner, hashSetVerifier(who, allowed, nonce, deadline), ownerPqSignature);

        nonces[owner] = nonce + 1;
        verifiers[who] = allowed;
        emit VerifierSet(who, allowed, nonce);
    }

    function getAttestation(address target, address publisher) external view returns (Attestation memory) {
        return _attestations[target][publisher];
    }

    /// @notice Current state of an attestation, re-checking the code at `target`.
    function statusOf(address target, address publisher) public view returns (Status) {
        Attestation storage a = _attestations[target][publisher];
        if (a.publisher == address(0)) return Status.None;
        if (a.revoked) return Status.Revoked;
        if (a.runtimeCodeHash != target.codehash) return Status.CodeChanged;
        return Status.Active;
    }

    function isAttested(address target, address publisher) external view returns (bool) {
        return statusOf(target, publisher) == Status.Active;
    }

    function publisherCount(address target) external view returns (uint256) {
        return _publishers[target].length;
    }

    function publisherAt(address target, uint256 index) external view returns (address) {
        return _publishers[target][index];
    }

    function hashAttest(
        address target,
        bytes32 runtimeCodeHash,
        bytes32 sourceHash,
        uint8 matchType,
        address publisher,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                ATTEST_TYPEHASH, block.chainid, address(this), target, runtimeCodeHash, sourceHash, matchType, publisher, nonce, deadline
            )
        );
    }

    function hashRevoke(address target, address publisher, uint256 nonce, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(REVOKE_TYPEHASH, block.chainid, address(this), target, publisher, nonce, deadline));
    }

    function hashSetVerifier(address who, bool allowed, uint256 nonce, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(SET_VERIFIER_TYPEHASH, block.chainid, address(this), who, allowed, owner, nonce, deadline));
    }

    /// @dev Reads the signer's registered key and checks the signature over the prefixed digest.
    /// An inactive precompile returns success with empty data, so return lengths are enforced.
    function _requireSignature(address signer, bytes32 digest, bytes calldata signature) private view returns (bytes32 keyHash) {
        if (signature.length != ML_DSA_87_SIGNATURE_BYTES) revert BadSignatureLength(signature.length);

        (bool statusOk, bytes memory statusRet) = PQC_KEY_STATUS.staticcall(abi.encodeWithSelector(PQC_KEY_STATUS_SELECTOR, signer));
        if (!statusOk || statusRet.length < 160) revert PrecompileInactive(PQC_KEY_STATUS);
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven) =
            abi.decode(statusRet, (bool, uint8, bytes, bool));
        if (!registered) revert KeyNotRegistered(signer);
        if (algorithmId != ALGORITHM_ML_DSA_87) revert WrongAlgorithm(algorithmId);
        if (!possessionProven) revert PossessionNotProven(signer);
        if (pubkey.length != ML_DSA_87_PUBLIC_KEY_BYTES) revert BadPublicKeyLength(pubkey.length);

        bytes memory message = bytes.concat(SIGN_PREFIX, digest);
        (bool verifyOk, bytes memory verifyRet) =
            PQC_VERIFY.staticcall(abi.encodeWithSelector(PQC_VERIFY_SELECTOR, pubkey, signature, message));
        if (!verifyOk || verifyRet.length != 32) revert PrecompileInactive(PQC_VERIFY);
        if (!abi.decode(verifyRet, (bool))) revert InvalidSignature();

        return keccak256(pubkey);
    }
}
