export const OPENAPI_SCHEMA_SNAPSHOT: Readonly<Record<string, unknown>> = Object.freeze(
{
  "BackupPlan": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "version",
      "enabled",
      "name",
      "intervalMinutes"
    ],
    "properties": {
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "enabled": {
        "type": "boolean"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      },
      "intervalMinutes": {
        "type": "integer",
        "minimum": 60,
        "maximum": 10080
      }
    }
  },
  "BackupExecution": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "startedAt",
      "completedAt",
      "result",
      "backupId",
      "message"
    ],
    "properties": {
      "startedAt": {
        "type": "string",
        "format": "date-time"
      },
      "completedAt": {
        "type": "string",
        "format": "date-time"
      },
      "result": {
        "enum": [
          "SUCCESS",
          "FAILURE"
        ]
      },
      "backupId": {
        "oneOf": [
          {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          {
            "type": "null"
          }
        ]
      },
      "message": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      }
    },
    "allOf": [
      {
        "if": {
          "properties": {
            "result": {
              "const": "SUCCESS"
            }
          },
          "required": [
            "result"
          ]
        },
        "then": {
          "properties": {
            "backupId": {
              "type": "string",
              "minLength": 1,
              "pattern": "\\S"
            }
          }
        },
        "else": {
          "properties": {
            "backupId": {
              "type": "null"
            }
          }
        }
      }
    ]
  },
  "BackupPlanStatus": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "plan",
      "nextRunAt",
      "executions"
    ],
    "properties": {
      "plan": {
        "$ref": "#/components/schemas/BackupPlan"
      },
      "nextRunAt": {
        "oneOf": [
          {
            "type": "string",
            "format": "date-time"
          },
          {
            "type": "null"
          }
        ]
      },
      "executions": {
        "type": "array",
        "maxItems": 20,
        "items": {
          "$ref": "#/components/schemas/BackupExecution"
        }
      }
    },
    "allOf": [
      {
        "if": {
          "properties": {
            "plan": {
              "properties": {
                "enabled": {
                  "const": true
                }
              },
              "required": [
                "enabled"
              ]
            }
          },
          "required": [
            "plan"
          ]
        },
        "then": {
          "properties": {
            "nextRunAt": {
              "type": "string",
              "format": "date-time"
            }
          }
        },
        "else": {
          "properties": {
            "nextRunAt": {
              "type": "null"
            }
          }
        }
      }
    ]
  },
  "PutapiV1AdminBackupPlanRequest": {
    "$ref": "#/components/schemas/BackupPlan"
  },
  "GetapiV1AdminBackupPlanResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/BackupPlanStatus"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminBackupPlanResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/BackupPlanStatus"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "LocalArchiveRecord": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "archiveId": {
        "type": "string",
        "pattern": "^ARCH-LOCAL-[a-f0-9]{64}$"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      },
      "createdBy": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "sourceKind": {
        "const": "LOCAL_FILE_SNAPSHOT"
      },
      "binding": {
        "const": "UNBOUND"
      },
      "eventFile": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "fileName": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          }
        },
        "required": [
          "fileName",
          "sha256"
        ]
      },
      "positionFile": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "fileName": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          }
        },
        "required": [
          "fileName",
          "sha256"
        ]
      },
      "reportId": {
        "type": "string",
        "pattern": "^RPT-LOCAL-[a-f0-9]{64}$"
      },
      "nodeCount": {
        "type": "integer",
        "minimum": 1
      },
      "positionCount": {
        "type": "integer",
        "minimum": 0
      },
      "durationS": {
        "type": "number",
        "minimum": 0
      }
    },
    "required": [
      "archiveId",
      "name",
      "createdAt",
      "createdBy",
      "sourceKind",
      "binding",
      "eventFile",
      "positionFile",
      "reportId",
      "nodeCount",
      "positionCount",
      "durationS"
    ]
  },
  "PostapiV1AdminLocalArchivesRequest": {
    "$ref": "#/components/schemas/LocalArchiveRequest"
  },
  "LocalArchiveRequest": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      }
    },
    "required": [
      "name"
    ]
  },
  "LocalArchiveList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/LocalArchiveRecord"
    }
  },
  "LocalArchiveReplay": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "initial": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "fileName": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "nodes": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "platformId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "time": {
                  "type": "number",
                  "minimum": 0
                },
                "longitude": {
                  "type": "number",
                  "minimum": -180,
                  "maximum": 180
                },
                "latitude": {
                  "type": "number",
                  "minimum": -90,
                  "maximum": 90
                },
                "altitude": {
                  "type": "number"
                },
                "speed": {
                  "type": "number",
                  "minimum": 0
                },
                "heading": {
                  "type": "number"
                },
                "name": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "type": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "side": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "sourceEventId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                }
              },
              "required": [
                "platformId",
                "time",
                "longitude",
                "latitude",
                "altitude",
                "speed",
                "name",
                "type",
                "sourceEventId"
              ]
            },
            "minItems": 1
          },
          "connections": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "sourceEventId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "time": {
                  "type": "number",
                  "minimum": 0
                },
                "scope": {
                  "const": "INTER_PLATFORM"
                },
                "source": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "platformName": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    },
                    "communicationName": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    },
                    "address": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    }
                  },
                  "required": [
                    "platformName",
                    "communicationName",
                    "address"
                  ]
                },
                "target": {
                  "type": "object",
                  "additionalProperties": false,
                  "properties": {
                    "platformName": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    },
                    "communicationName": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    },
                    "address": {
                      "type": "string",
                      "minLength": 1,
                      "pattern": "\\S"
                    }
                  },
                  "required": [
                    "platformName",
                    "communicationName",
                    "address"
                  ]
                },
                "sourceType": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "targetType": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                }
              },
              "required": [
                "sourceEventId",
                "time",
                "scope",
                "source",
                "target",
                "sourceType",
                "targetType"
              ]
            }
          },
          "deviceEvents": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "sourceEventId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "time": {
                  "type": "number",
                  "minimum": 0
                },
                "platformId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "deviceId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "kind": {
                  "enum": [
                    "COMMUNICATION",
                    "JAMMING"
                  ]
                },
                "active": {
                  "type": "boolean"
                },
                "frequencyHz": {
                  "type": "number",
                  "exclusiveMinimum": 0
                },
                "bandwidthHz": {
                  "type": "number",
                  "exclusiveMinimum": 0
                }
              },
              "required": [
                "sourceEventId",
                "time",
                "platformId",
                "deviceId",
                "kind",
                "active"
              ]
            }
          },
          "messageLinks": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "id": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "type": {
                  "enum": [
                    "SAT",
                    "MICROWAVE",
                    "DATALINK",
                    "FIBER"
                  ]
                },
                "sourcePlatformId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "targetPlatformId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "sourceDeviceId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "targetDeviceId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "records": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "sourceEventId": {
                        "type": "string",
                        "minLength": 1,
                        "pattern": "\\S"
                      },
                      "transmitEventId": {
                        "type": "string",
                        "minLength": 1,
                        "pattern": "\\S"
                      },
                      "time": {
                        "type": "number",
                        "minimum": 0
                      },
                      "source": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "platformName": {
                            "type": "string",
                            "minLength": 1,
                            "pattern": "\\S"
                          },
                          "communicationName": {
                            "type": "string",
                            "minLength": 1,
                            "pattern": "\\S"
                          }
                        },
                        "required": [
                          "platformName",
                          "communicationName"
                        ]
                      },
                      "target": {
                        "type": "object",
                        "additionalProperties": false,
                        "properties": {
                          "platformName": {
                            "type": "string",
                            "minLength": 1,
                            "pattern": "\\S"
                          },
                          "communicationName": {
                            "type": "string",
                            "minLength": 1,
                            "pattern": "\\S"
                          }
                        },
                        "required": [
                          "platformName",
                          "communicationName"
                        ]
                      },
                      "messageType": {
                        "type": "string",
                        "minLength": 1,
                        "pattern": "\\S"
                      },
                      "messageSizeBits": {
                        "type": "number",
                        "minimum": 0
                      },
                      "delayS": {
                        "type": "number",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "sourceEventId",
                      "transmitEventId",
                      "time",
                      "source",
                      "target",
                      "messageType",
                      "messageSizeBits",
                      "delayS"
                    ]
                  }
                },
                "firstTimeS": {
                  "type": "number",
                  "minimum": 0
                },
                "lastTimeS": {
                  "type": "number",
                  "minimum": 0
                },
                "activeIntervals": {
                  "type": "array",
                  "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "properties": {
                      "startTimeS": {
                        "type": "number",
                        "minimum": 0
                      },
                      "endTimeS": {
                        "type": "number",
                        "minimum": 0
                      }
                    },
                    "required": [
                      "startTimeS",
                      "endTimeS"
                    ]
                  }
                },
                "messageCount": {
                  "type": "integer",
                  "minimum": 0
                },
                "messageTypes": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "\\S"
                  },
                  "uniqueItems": true
                },
                "direction": {
                  "enum": [
                    "FORWARD",
                    "REVERSE"
                  ]
                },
                "medianDelayS": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "required": [
                "id",
                "type",
                "sourcePlatformId",
                "targetPlatformId",
                "sourceDeviceId",
                "targetDeviceId",
                "records",
                "firstTimeS",
                "lastTimeS",
                "activeIntervals",
                "messageCount",
                "messageTypes",
                "medianDelayS"
              ]
            }
          },
          "platformDeletions": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "sourceEventId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "platformId": {
                  "type": "string",
                  "minLength": 1,
                  "pattern": "\\S"
                },
                "time": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "required": [
                "sourceEventId",
                "platformId",
                "time"
              ]
            }
          }
        },
        "required": [
          "fileName",
          "sha256",
          "nodes"
        ]
      },
      "fileName": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "sha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "durationS": {
        "type": "number",
        "minimum": 0
      },
      "recordCount": {
        "type": "integer",
        "minimum": 0
      },
      "tracks": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "platformId": {
              "type": "string",
              "minLength": 1,
              "pattern": "\\S"
            },
            "positions": {
              "type": "array",
              "items": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                  "platformId": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "\\S"
                  },
                  "time": {
                    "type": "number",
                    "minimum": 0
                  },
                  "longitude": {
                    "type": "number",
                    "minimum": -180,
                    "maximum": 180
                  },
                  "latitude": {
                    "type": "number",
                    "minimum": -90,
                    "maximum": 90
                  },
                  "altitude": {
                    "type": "number"
                  },
                  "speed": {
                    "type": "number",
                    "minimum": 0
                  },
                  "heading": {
                    "type": "number"
                  }
                },
                "required": [
                  "platformId",
                  "time",
                  "longitude",
                  "latitude",
                  "altitude",
                  "speed",
                  "heading"
                ]
              },
              "minItems": 1
            }
          },
          "required": [
            "platformId",
            "positions"
          ]
        }
      },
      "issueCount": {
        "type": "integer",
        "minimum": 0
      },
      "issues": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "line": {
              "type": "integer",
              "minimum": 1
            },
            "message": {
              "type": "string"
            }
          },
          "required": [
            "line",
            "message"
          ]
        }
      },
      "waitingForLine": {
        "type": "boolean"
      }
    },
    "required": [
      "initial",
      "fileName",
      "sha256",
      "durationS",
      "recordCount",
      "tracks",
      "issueCount",
      "issues",
      "waitingForLine"
    ]
  },
  "LocalArchiveSnapshot": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "record": {
        "$ref": "#/components/schemas/LocalArchiveRecord"
      },
      "replay": {
        "$ref": "#/components/schemas/LocalArchiveReplay"
      },
      "report": {
        "$ref": "#/components/schemas/Report"
      }
    },
    "required": [
      "record",
      "replay",
      "report"
    ]
  },
  "GetapiV1AdminLocalArchivesResponse": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/LocalArchiveList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    },
    "required": [
      "ok",
      "data",
      "meta"
    ]
  },
  "PostapiV1AdminLocalArchivesResponse": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/LocalArchiveRecord"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    },
    "required": [
      "ok",
      "data",
      "meta"
    ]
  },
  "GetapiV1ArchivesArchiveIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/LocalArchiveSnapshot"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    },
    "required": [
      "ok",
      "data",
      "meta"
    ]
  },
  "LocalReportEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "eventFile",
      "positionFile",
      "startTimeS",
      "endTimeS",
      "simulationComplete",
      "positionCount",
      "positionIssueCount",
      "waitingForPositionLine",
      "eventCount",
      "eventWarningCount",
      "nodes",
      "eventCounts",
      "connections",
      "deviceEvents"
    ],
    "properties": {
      "eventFile": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "fileName",
          "sha256"
        ],
        "properties": {
          "fileName": {
            "type": "string",
            "minLength": 1
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          }
        }
      },
      "positionFile": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "fileName",
          "sha256"
        ],
        "properties": {
          "fileName": {
            "type": "string",
            "minLength": 1
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          }
        }
      },
      "startTimeS": {
        "type": "number",
        "minimum": 0
      },
      "endTimeS": {
        "type": "number",
        "minimum": 0
      },
      "simulationComplete": {
        "type": "boolean"
      },
      "positionCount": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "positionIssueCount": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "waitingForPositionLine": {
        "type": "boolean"
      },
      "eventCount": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "eventWarningCount": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "nodes": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "platformId",
            "name",
            "type",
            "side",
            "positionCount",
            "firstTimeS",
            "lastTimeS"
          ],
          "properties": {
            "platformId": {
              "type": "string",
              "minLength": 1
            },
            "name": {
              "type": "string",
              "minLength": 1
            },
            "type": {
              "type": "string",
              "minLength": 1
            },
            "side": {
              "type": "string",
              "minLength": 1
            },
            "positionCount": {
              "type": "integer",
              "minimum": 0,
              "maximum": 9007199254740991
            },
            "firstTimeS": {
              "type": "number",
              "minimum": 0
            },
            "lastTimeS": {
              "type": "number",
              "minimum": 0
            }
          }
        },
        "minItems": 1
      },
      "relatedNodeIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "eventCounts": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "type",
            "count"
          ],
          "properties": {
            "type": {
              "type": "string",
              "minLength": 1
            },
            "count": {
              "type": "integer",
              "minimum": 1,
              "maximum": 9007199254740991
            }
          }
        }
      },
      "connections": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "eventId",
            "time",
            "scope",
            "sourcePlatformId",
            "sourceDeviceId",
            "targetPlatformId",
            "targetDeviceId"
          ],
          "properties": {
            "eventId": {
              "type": "string",
              "minLength": 1
            },
            "time": {
              "type": "number",
              "minimum": 0
            },
            "scope": {
              "enum": [
                "INTERNAL",
                "INTER_PLATFORM"
              ]
            },
            "sourcePlatformId": {
              "type": "string",
              "minLength": 1
            },
            "sourceDeviceId": {
              "type": "string",
              "minLength": 1
            },
            "targetPlatformId": {
              "type": "string",
              "minLength": 1
            },
            "targetDeviceId": {
              "type": "string",
              "minLength": 1
            }
          }
        }
      },
      "deviceEvents": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "eventId",
            "type",
            "time",
            "platformId",
            "deviceId"
          ],
          "properties": {
            "eventId": {
              "type": "string",
              "minLength": 1
            },
            "type": {
              "type": "string",
              "minLength": 1
            },
            "time": {
              "type": "number",
              "minimum": 0
            },
            "platformId": {
              "type": "string",
              "minLength": 1
            },
            "deviceId": {
              "type": "string",
              "minLength": 1
            }
          }
        }
      },
      "detectionEvents": {
        "type": "array",
        "description": "ESM/传感器侦测规范事件；源文件未给出的目标、频段、概率、结论为 null，不补默认值。",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "eventId",
            "time",
            "type",
            "platformId",
            "sensorId",
            "targetPlatformId",
            "frequencyMinHz",
            "frequencyMaxHz",
            "probability",
            "detected"
          ],
          "properties": {
            "eventId": {
              "type": "string",
              "minLength": 1
            },
            "time": {
              "type": "number",
              "minimum": 0
            },
            "type": {
              "enum": [
                "SENSOR_DETECTION_CHANGED",
                "SENSOR_TRACK_INITIATED",
                "SENSOR_TRACK_UPDATED",
                "SENSOR_TRACK_DROPPED"
              ]
            },
            "platformId": {
              "type": "string",
              "minLength": 1
            },
            "sensorId": {
              "type": "string",
              "minLength": 1
            },
            "targetPlatformId": {
              "type": [
                "string",
                "null"
              ],
              "minLength": 1
            },
            "frequencyMinHz": {
              "type": [
                "number",
                "null"
              ],
              "exclusiveMinimum": 0
            },
            "frequencyMaxHz": {
              "type": [
                "number",
                "null"
              ],
              "exclusiveMinimum": 0
            },
            "probability": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 0,
              "maximum": 1
            },
            "detected": {
              "type": [
                "boolean",
                "null"
              ]
            }
          }
        }
      },
      "switchEvents": {
        "type": "array",
        "description": "链路切换事件；由引擎切换输出解析，未发生或未解析时省略。",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "eventId",
            "time",
            "demandId",
            "ruleId",
            "fromDeviceId",
            "toDeviceId",
            "fromLinkId",
            "toLinkId",
            "stableChecks"
          ],
          "properties": {
            "eventId": {
              "type": "string",
              "minLength": 1
            },
            "time": {
              "type": "number",
              "minimum": 0
            },
            "demandId": {
              "type": "string",
              "minLength": 1
            },
            "ruleId": {
              "type": [
                "string",
                "null"
              ],
              "minLength": 1
            },
            "fromDeviceId": {
              "type": "string",
              "minLength": 1
            },
            "toDeviceId": {
              "type": "string",
              "minLength": 1
            },
            "fromLinkId": {
              "type": [
                "string",
                "null"
              ],
              "minLength": 1
            },
            "toLinkId": {
              "type": [
                "string",
                "null"
              ],
              "minLength": 1
            },
            "stableChecks": {
              "type": [
                "integer",
                "null"
              ],
              "minimum": 0
            }
          }
        }
      },
      "qualityKpis": {
        "type": "object",
        "additionalProperties": false,
        "description": "评估指标；引擎提供质量与干扰输出时填写，缺省项显示暂无数据。",
        "properties": {
          "averageConnectedDurationS": {
            "type": "number",
            "minimum": 0
          },
          "averageJsrDb": {
            "type": "number"
          },
          "averageBer": {
            "type": "number",
            "minimum": 0,
            "maximum": 1
          },
          "jammingDurationS": {
            "type": "number",
            "minimum": 0
          }
        }
      },
      "quality": {
        "$ref": "#/components/schemas/QualityDataset"
      },
      "engineFrameArchive": {
        "type": "object",
        "additionalProperties": false,
        "description": "Received engine-frame archive only. Segment rows are not merged into logical links; detailTruncated means report/UI projections are bounded and the verified raw JSONL must be downloaded for full detail.",
        "required": [
          "sourceSha256",
          "frameCount",
          "firstSimulationTime",
          "lastSimulationTime",
          "missingFieldNames",
          "segmentRows",
          "switchRows",
          "eventRows"
        ],
        "properties": {
          "sourceSha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "frameCount": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "firstSimulationTime": {
            "type": [
              "number",
              "null"
            ],
            "minimum": 0
          },
          "lastSimulationTime": {
            "type": [
              "number",
              "null"
            ],
            "minimum": 0
          },
          "missingFieldNames": {
            "type": "array",
            "items": {
              "type": "string",
              "minLength": 1
            }
          },
          "segmentRows": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": true
            }
          },
          "switchRows": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": true
            }
          },
          "eventRows": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": true
            }
          },
          "detailTruncated": {
            "type": "boolean"
          },
          "retainedDetailRows": {
            "type": "integer",
            "minimum": 0,
            "maximum": 9007199254740991
          },
          "detailDeferred": {
            "type": "boolean"
          },
          "aggregate": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "uniqueSingleSegmentCount",
              "switchCount",
              "missing"
            ],
            "properties": {
              "uniqueSingleSegmentCount": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "averageGxbDb": {
                "type": "number"
              },
              "averageBer": {
                "type": "number",
                "minimum": 0,
                "maximum": 1
              },
              "switchCount": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              },
              "averageConnectedDurationS": {
                "type": "number",
                "minimum": 0
              },
              "jammingDurationS": {
                "type": "number",
                "minimum": 0
              },
              "switchCountTrend": {
                "type": "array",
                "minItems": 1,
                "maxItems": 5000,
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "time",
                    "value"
                  ],
                  "properties": {
                    "time": {
                      "type": "number",
                      "minimum": 0
                    },
                    "value": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    },
                    "breakBefore": {
                      "type": "boolean"
                    }
                  }
                }
              },
              "jammingDurationTrend": {
                "type": "array",
                "minItems": 1,
                "maxItems": 5000,
                "items": {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "time",
                    "value"
                  ],
                  "properties": {
                    "time": {
                      "type": "number",
                      "minimum": 0
                    },
                    "value": {
                      "type": "number",
                      "minimum": 0
                    },
                    "breakBefore": {
                      "type": "boolean"
                    }
                  }
                }
              },
              "missing": {
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1
                }
              }
            }
          }
        }
      },
      "engineCsv": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "sourceSha256",
          "files",
          "missing"
        ],
        "properties": {
          "sourceSha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "files": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "fileName",
                "rowCount",
                "sha256",
                "status",
                "skippedCount"
              ],
              "properties": {
                "fileName": {
                  "type": "string",
                  "minLength": 1
                },
                "rowCount": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                },
                "sha256": {
                  "type": "string",
                  "pattern": "^[a-f0-9]{64}$"
                },
                "status": {
                  "enum": [
                    "COMPLETE",
                    "PARTIAL"
                  ]
                },
                "skippedCount": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 9007199254740991
                },
                "reason": {
                  "type": "string",
                  "minLength": 1
                }
              }
            }
          },
          "missing": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "required": [
                "fileName",
                "status",
                "reason"
              ],
              "properties": {
                "fileName": {
                  "type": "string",
                  "minLength": 1
                },
                "status": {
                  "const": "SOURCE_MISSING"
                },
                "reason": {
                  "type": "string",
                  "minLength": 1
                }
              }
            }
          }
        }
      },
      "qualityJammingDurationTrend": {
        "type": "array",
        "minItems": 1,
        "maxItems": 5000,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "time",
            "value"
          ],
          "properties": {
            "time": {
              "type": "number",
              "minimum": 0
            },
            "value": {
              "type": "number",
              "minimum": 0
            },
            "breakBefore": {
              "type": "boolean"
            }
          }
        }
      },
      "qualityConnectivityRates": {
        "type": "array",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "linkId",
            "value"
          ],
          "properties": {
            "linkId": {
              "type": "string",
              "minLength": 1
            },
            "value": {
              "type": "number",
              "minimum": 0,
              "maximum": 100
            }
          }
        }
      }
    }
  },
  "LocalReportExportResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "reportId",
      "generated",
      "status",
      "format",
      "watermark",
      "verifiedAt",
      "filePath",
      "sha256"
    ],
    "properties": {
      "reportId": {
        "type": "string",
        "pattern": "^RPT-LOCAL-[a-f0-9]{64}(?:-Q-[a-f0-9]{64})?$"
      },
      "generated": {
        "const": true
      },
      "status": {
        "const": "SUCCESS"
      },
      "format": {
        "enum": [
          "HTML",
          "PDF",
          "CSV"
        ]
      },
      "watermark": {
        "type": "string",
        "minLength": 1
      },
      "verifiedAt": {
        "type": "string",
        "format": "date-time"
      },
      "filePath": {
        "type": "string",
        "minLength": 1
      },
      "sha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      }
    }
  },
  "ReportExportOutcome": {
    "oneOf": [
      {
        "$ref": "#/components/schemas/ReportExportResult"
      },
      {
        "$ref": "#/components/schemas/LocalReportExportResult"
      }
    ]
  },
  "DeleteapiV1AdminEquipmentEquipmentIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "EquipmentCreateRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EquipmentParameter"
      },
      {
        "properties": {
          "readOnly": {
            "const": false
          },
          "version": {
            "const": 1
          }
        }
      },
      {
        "$ref": "#/components/schemas/EquipmentLinkWriteParameters"
      }
    ]
  },
  "EquipmentUpdateRequest": {
    "allOf": [
      {
        "$ref": "#/components/schemas/EquipmentParameter"
      },
      {
        "properties": {
          "readOnly": {
            "const": false
          }
        }
      },
      {
        "$ref": "#/components/schemas/EquipmentLinkWriteParameters"
      }
    ]
  },
  "EquipmentParameter": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "equipmentId",
      "type",
      "frequencyMinMHz",
      "frequencyMaxMHz",
      "modulation",
      "berThreshold",
      "readOnly",
      "version"
    ],
    "properties": {
      "equipmentId": {
        "type": "string",
        "pattern": "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
      },
      "type": {
        "type": "string",
        "minLength": 1,
        "maxLength": 100,
        "pattern": "\\S"
      },
      "frequencyMinMHz": {
        "type": [
          "number",
          "null"
        ],
        "exclusiveMinimum": 0
      },
      "frequencyMaxMHz": {
        "type": [
          "number",
          "null"
        ],
        "exclusiveMinimum": 0
      },
      "modulation": {
        "type": [
          "string",
          "null"
        ],
        "minLength": 1,
        "maxLength": 32,
        "pattern": "\\S"
      },
      "berThreshold": {
        "type": [
          "number",
          "null"
        ],
        "minimum": 0,
        "maximum": 1
      },
      "readOnly": {
        "type": "boolean"
      },
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "bandwidthMHz": {
        "type": [
          "number",
          "null"
        ],
        "exclusiveMinimum": 0
      },
      "txPowerW": {
        "type": [
          "number",
          "null"
        ],
        "minimum": 0
      },
      "dataRateMbps": {
        "type": [
          "number",
          "null"
        ],
        "exclusiveMinimum": 0
      },
      "active": {
        "type": "boolean",
        "default": true,
        "description": "缺省视为启用；停用后保留既有引用和历史，但不能登记新引用。"
      }
    },
    "description": "管理员维护的装备默认参数；频率单位 MHz，两端同时为空或为有限正数，且下限不得大于上限（由服务端跨字段校验）。未配置使用 null。active 缺省为 true；停用仅限制后续选用，不改写既有引用和历史。只读由服务端控制；写入只允许 false。创建版本 1，更新携带当前版本。"
  },
  "EquipmentLinkWriteParameters": {
    "type": "object",
    "description": "仅装备新增和更新使用的链路类型条件约束。EquipmentParameter 读取保持兼容历史类型和值；未知历史类型不推断为任一通信类型。频率范围同时填写、下限不大于上限等跨字段关系由服务端运行时校验。",
    "required": [
      "type"
    ],
    "allOf": [
      {
        "if": {
          "properties": {
            "type": {
              "const": "卫星通信设备"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "modulation": {
              "enum": [
                "BPSK",
                "QPSK",
                null
              ]
            },
            "txPowerW": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 0,
              "maximum": 1000
            },
            "dataRateMbps": {
              "enum": [
                0.016,
                null
              ]
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "微波通信设备"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "modulation": {
              "enum": [
                "BPSK",
                "QPSK",
                null
              ]
            },
            "txPowerW": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 0,
              "maximum": 100
            },
            "dataRateMbps": {
              "enum": [
                80,
                null
              ]
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "数传通信设备"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "modulation": {
              "enum": [
                "BPSK",
                "QPSK",
                null
              ]
            },
            "txPowerW": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 0,
              "maximum": 100
            },
            "dataRateMbps": {
              "enum": [
                0.0064,
                0.0128,
                0.0256,
                0.0512,
                1,
                2,
                4,
                8,
                16,
                null
              ]
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "激光通信设备"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "modulation": {
              "enum": [
                "OOK",
                null
              ]
            },
            "txPowerW": {
              "type": [
                "number",
                "null"
              ],
              "exclusiveMinimum": 0,
              "maximum": 100
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "光纤通信设备"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "modulation": {
              "enum": [
                "BPSK",
                "QPSK",
                null
              ]
            },
            "txPowerW": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 0,
              "maximum": 100
            },
            "dataRateMbps": {
              "type": [
                "number",
                "null"
              ],
              "minimum": 10,
              "maximum": 1000
            }
          }
        }
      }
    ]
  },
  "EquipmentReference": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "equipmentId",
      "scenarioId",
      "linkId",
      "equipmentVersion"
    ],
    "properties": {
      "equipmentId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "scenarioId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "linkId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "equipmentVersion": {
        "type": "integer",
        "minimum": 1
      }
    },
    "description": "新增登记仅允许类型与目标链路匹配的已明确通信设备；未知历史类型不能新增引用。已保存的历史引用仅在参数来源和值未变更时兼容。"
  },
  "EquipmentDetails": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "history",
      "references"
    ],
    "properties": {
      "history": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EquipmentParameter"
        }
      },
      "references": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EquipmentReference"
        }
      }
    }
  },
  "EquipmentReferenceRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "reference",
      "remove"
    ],
    "properties": {
      "reference": {
        "$ref": "#/components/schemas/EquipmentReference"
      },
      "remove": {
        "type": "boolean"
      }
    }
  },
  "MenuPaths": {
    "type": "array",
    "minItems": 1,
    "uniqueItems": true,
    "items": {
      "type": "string",
      "enum": [
        "/situation",
        "/scenarios",
        "/reports",
        "/replays",
        "/blueprint",
        "/interactions",
        "/traceability",
        "/admin/data-exchange",
        "/admin",
        "/admin?section=equipment-library",
        "/admin?section=scenario-templates",
        "/admin?section=audit-logs",
        "/admin?section=master-data",
        "/admin?section=database-backup",
        "/admin?section=simulation-data",
        "/admin?section=runtime-status"
      ]
    }
  },
  "RoleProfile": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "profileId",
      "name",
      "baseRole",
      "permissions",
      "menuPaths"
    ],
    "properties": {
      "profileId": {
        "type": "string",
        "pattern": "^[A-Za-z0-9_-]{1,64}$"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 64
      },
      "baseRole": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "permissions": {
        "type": "array",
        "items": {
          "type": "string"
        },
        "uniqueItems": true,
        "contains": {
          "const": "BUSINESS_READ"
        }
      },
      "menuPaths": {
        "$ref": "#/components/schemas/RoleProfileMenuPaths"
      }
    },
    "allOf": [
      {
        "if": {
          "properties": {
            "baseRole": {
              "const": "OPERATOR"
            }
          },
          "required": [
            "baseRole"
          ]
        },
        "then": {
          "properties": {
            "permissions": {
              "items": {
                "enum": [
                  "BUSINESS_READ",
                  "SCENARIO_DRAFT_WRITE",
                  "SIMULATION_CONTROL",
                  "ORDINARY_REPORT_EXPORT"
                ]
              }
            },
            "menuPaths": {
              "items": {
                "enum": [
                  "/situation",
                  "/scenarios",
                  "/reports",
                  "/replays",
                  "/blueprint",
                  "/interactions",
                  "/traceability",
                  "/admin/data-exchange"
                ]
              }
            }
          }
        },
        "else": {
          "properties": {
            "permissions": {
              "contains": {
                "const": "USER_ROLE_MAINTAIN"
              }
            },
            "menuPaths": {
              "contains": {
                "const": "/admin"
              }
            }
          }
        }
      }
    ]
  },
  "RoleAssignment": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "userId",
      "profileId"
    ],
    "properties": {
      "userId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "profileId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      }
    }
  },
  "AccessControlConfig": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "version",
      "profiles",
      "assignments"
    ],
    "properties": {
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "profiles": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/RoleProfile"
        },
        "maxItems": 100,
        "uniqueItems": true
      },
      "assignments": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/RoleAssignment"
        },
        "maxItems": 1000,
        "uniqueItems": true
      }
    }
  },
  "GetapiV1AdminEquipmentEquipmentIdDetailsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EquipmentDetails"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminEquipmentEquipmentIdReferenceResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EquipmentDetails"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminAccessControlResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AccessControlConfig"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminAccessControlResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AccessControlConfig"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminAccessControlRequest": {
    "$ref": "#/components/schemas/AccessControlConfigWrite"
  },
  "PutapiV1AdminEquipmentEquipmentIdReferenceRequest": {
    "$ref": "#/components/schemas/EquipmentReferenceRequest"
  },
  "EquipmentParameterList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/EquipmentParameter"
    }
  },
  "GetapiV1AdminEquipmentResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EquipmentParameterList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminEquipmentResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EquipmentParameter"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminEquipmentRequest": {
    "$ref": "#/components/schemas/EquipmentCreateRequest"
  },
  "PutapiV1AdminEquipmentEquipmentIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EquipmentParameter"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminEquipmentEquipmentIdRequest": {
    "$ref": "#/components/schemas/EquipmentUpdateRequest"
  },
  "Position": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "longitude",
      "latitude",
      "altitude"
    ],
    "properties": {
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "altitude": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "Waypoint": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "longitude",
      "latitude",
      "altitude",
      "speed",
      "arrivalTime"
    ],
    "properties": {
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "altitude": {
        "type": "number",
        "minimum": 0
      },
      "speed": {
        "type": "number",
        "minimum": 0
      },
      "arrivalTime": {
        "type": "number",
        "minimum": 0
      },
      "heading": {
        "type": "number",
        "minimum": 0,
        "maximum": 360
      },
      "acceleration": {
        "type": "number"
      }
    }
  },
  "AntennaGain": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "tx",
      "rx"
    ],
    "properties": {
      "tx": {
        "type": "number"
      },
      "rx": {
        "type": "number"
      }
    }
  },
  "FrequencyRange": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "min",
      "max"
    ],
    "properties": {
      "min": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "max": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "Environment": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "seaState",
      "rainRateMmPerHour",
      "multipathEnabled"
    ],
    "properties": {
      "simClockSpeed": {
        "type": "number",
        "exclusiveMinimum": 0,
        "default": 2
      },
      "rainCloudAttenuation": {
        "type": "string",
        "enum": [
          "none",
          "lightRain",
          "moderateRain",
          "heavyRain",
          "stormRain"
        ],
        "default": "lightRain",
        "description": "雨强档位：无雨 0、小雨 10、中雨 25、大雨 50、暴雨 100 mm/h；界面选择后同步降雨强度。"
      },
      "cloudAltitudeMinM": {
        "type": "number",
        "minimum": 0,
        "default": 500,
        "description": "云层下限高度，单位 m。"
      },
      "cloudAltitudeMaxM": {
        "type": "number",
        "minimum": 0,
        "default": 2000,
        "description": "云层上限高度，单位 m，须高于下限。"
      },
      "cloudWaterDensityGM3": {
        "type": "number",
        "minimum": 0,
        "default": 0.5,
        "description": "云中液态水密度，单位 g/m³。"
      },
      "seaPolygon": {
        "type": "array",
        "minItems": 3,
        "maxItems": 64,
        "description": "海面多径衰落启用后在地图上框选的海面区域顶点，按绘制顺序首尾闭合；缺省表示未框选，脚本不写坐标。",
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "longitude",
            "latitude"
          ],
          "properties": {
            "longitude": {
              "type": "number",
              "minimum": -180,
              "maximum": 180
            },
            "latitude": {
              "type": "number",
              "minimum": -90,
              "maximum": 90
            }
          }
        }
      },
      "rainEnabled": {
        "type": "boolean",
        "default": true
      },
      "rainAltitudeLimitM": {
        "type": "number",
        "minimum": 0,
        "maximum": 30000,
        "default": 3000,
        "description": "雨区顶部高度，单位 m。"
      },
      "rainAttenuationDb": {
        "type": "number",
        "minimum": 0,
        "default": 0,
        "description": "固定雨衰兜底值，单位 dB；仅雨强为 0 时生效。"
      },
      "cloudEnabled": {
        "type": "boolean",
        "default": true
      },
      "atmosphereEnabled": {
        "type": "boolean",
        "default": true
      },
      "atmosphereModel": {
        "type": "string",
        "enum": [
          "itu",
          "simplified",
          "auto"
        ],
        "default": "itu"
      },
      "simplifiedAttenuationDbPerKm": {
        "type": "number",
        "minimum": 0,
        "default": 0,
        "description": "简化大气衰减率，单位 dB/km；大于 0 时优先于 ITU 模型。"
      },
      "polarizationMismatchDb": {
        "type": "number",
        "minimum": 0,
        "default": 0
      },
      "pointingErrorDb": {
        "type": "number",
        "minimum": 0,
        "default": 0
      },
      "seaLowAltitudeThresholdM": {
        "type": "number",
        "minimum": 0,
        "default": 100,
        "description": "贴海飞行高度阈值，单位 m。"
      },
      "seaPathOverSeaThresholdKm": {
        "type": "number",
        "minimum": 0,
        "default": 30,
        "description": "跨海距离阈值，单位 km。"
      },
      "seaModel": {
        "type": "string",
        "enum": [
          "coarse",
          "fine"
        ],
        "default": "coarse"
      },
      "seaPolarization": {
        "type": "string",
        "enum": [
          "vertical",
          "horizontal"
        ],
        "default": "vertical"
      },
      "seaWaterTempC": {
        "type": "number",
        "minimum": -2,
        "maximum": 30,
        "default": 20
      },
      "seaSurfaceRoughnessM": {
        "type": "number",
        "minimum": 0,
        "maximum": 5,
        "default": 0,
        "description": "海面高度标准差 σh，单位 m；不大于 0 时按海况等级推导。"
      },
      "seaState": {
        "type": "number",
        "minimum": 0
      },
      "rainRateMmPerHour": {
        "type": "number",
        "minimum": 0
      },
      "multipathEnabled": {
        "type": "boolean"
      }
    }
  },
  "ScenarioIdentity": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "name",
      "description",
      "startTime",
      "duration",
      "timeStep",
      "environment"
    ],
    "properties": {
      "id": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "maxLength": 128
      },
      "description": {
        "type": "string",
        "maxLength": 512
      },
      "startTime": {
        "type": "string",
        "format": "date-time"
      },
      "duration": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "timeStep": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "environment": {
        "$ref": "#/components/schemas/Environment"
      },
      "phases": {
        "type": "array",
        "maxItems": 64,
        "items": {
          "$ref": "#/components/schemas/TaskPhase"
        },
        "description": "用户保存的任务阶段计划；阶段不重叠且不超过duration；缺省时不推断阶段。"
      },
      "realtime": {
        "type": "boolean",
        "description": "新模板实时运行开关；旧场景缺省时按实时模式读取。"
      }
    }
  },
  "PlatformWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/Platform"
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "COMMUNICATION_SATELLITE"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "required": [
            "satelliteType"
          ],
          "properties": {
            "satelliteType": {
              "const": "TIANTONG"
            }
          }
        }
      }
    ]
  },
  "ScenarioConfigWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/ScenarioConfig"
      },
      {
        "$ref": "#/components/schemas/ScenarioConfigWriteConstraints"
      }
    ],
    "description": "写入时每台干扰设备的 platformId 必须指向当前 platforms 中的地面干扰站或机载干扰平台；跨集合归属由共享运行时校验拒绝，ScenarioConfig 读取仍兼容旧归属。"
  },
  "ScenarioConfigWriteConstraints": {
    "properties": {
      "informationDemand": {
        "items": {
          "$ref": "#/components/schemas/InformationDemandWrite"
        },
        "type": "array"
      },
      "jammers": {
        "items": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Jammer"
            },
            {
              "properties": {
                "defaultPower": {
                  "exclusiveMinimum": 0,
                  "type": "number"
                }
              }
            }
          ]
        },
        "type": "array"
      },
      "linkSettings": {
        "$ref": "#/components/schemas/ScenarioLinkSettingsWrite"
      },
      "links": {
        "items": {
          "$ref": "#/components/schemas/LinkWrite"
        },
        "type": "array"
      },
      "platforms": {
        "items": {
          "$ref": "#/components/schemas/PlatformWrite"
        },
        "type": "array"
      },
      "sensors": {
        "items": {
          "allOf": [
            {
              "$ref": "#/components/schemas/Sensor"
            },
            {
              "properties": {
                "detectionRange": {
                  "exclusiveMinimum": 0,
                  "type": "number"
                }
              }
            }
          ]
        },
        "type": "array"
      }
    }
  },
  "ScenarioImportConfig": {
    "allOf": [
      {
        "additionalProperties": false,
        "properties": {
          "deviceParameters": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/deviceParameters"
          },
          "informationDemand": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/informationDemand"
          },
          "jammers": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/jammers"
          },
          "jammingEnabled": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/jammingEnabled"
          },
          "linkSettings": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/linkSettings"
          },
          "links": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/links"
          },
          "output": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/output"
          },
          "platforms": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/platforms"
          },
          "scenario": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/scenario"
          },
          "schemaVersion": {
            "pattern": "^[0-9]+\\.[0-9]+(?![\\s\\S])",
            "type": "string"
          },
          "sensors": {
            "$ref": "#/components/schemas/ScenarioConfig/properties/sensors"
          }
        },
        "required": [
          "schemaVersion",
          "scenario",
          "platforms",
          "links",
          "jammers",
          "sensors",
          "output",
          "informationDemand"
        ],
        "type": "object"
      },
      {
        "$ref": "#/components/schemas/ScenarioConfigWriteConstraints"
      },
      {
        "$ref": "#/components/schemas/ScenarioBusinessRequirement"
      }
    ]
  },
  "Platform": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "name",
      "type",
      "category",
      "initialPosition",
      "waypoints",
      "linkIds",
      "sensorIds",
      "jammerIds"
    ],
    "properties": {
      "id": {
        "type": "string",
        "minLength": 1
      },
      "name": {
        "type": "string",
        "minLength": 1
      },
      "type": {
        "type": "string",
        "enum": [
          "REAR_COMMAND_NODE",
          "FORWARD_RELAY_NODE",
          "GROUND_CLUSTER_COMMAND_NODE",
          "AIRBORNE_MISSION_CLUSTER",
          "COMMUNICATION_SATELLITE",
          "GROUND_JAMMER_DETECTION_STATION",
          "AIRBORNE_JAMMER_PLATFORM"
        ]
      },
      "satelliteType": {
        "type": "string",
        "enum": [
          "TIANTONG",
          "SHENTONG"
        ],
        "description": "仅通信卫星使用。读取旧场景允许神通卫星或省略该字段，新写入仅接受天通卫星。"
      },
      "faction": {
        "type": "string",
        "enum": [
          "BLUE",
          "RED",
          "NEUTRAL"
        ],
        "description": "所属阵营（蓝/红/中立）；旧场景缺省时按平台类型推断，不自动回写。"
      },
      "category": {
        "type": "string",
        "enum": [
          "ground",
          "air",
          "space"
        ]
      },
      "initialPosition": {
        "$ref": "#/components/schemas/Position"
      },
      "waypoints": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Waypoint"
        }
      },
      "linkIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "sensorIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "jammerIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "loiterWaypoints": {
        "type": "array",
        "minItems": 2,
        "items": {
          "$ref": "#/components/schemas/TemplateRoutePoint"
        }
      },
      "returnPlan": {
        "$ref": "#/components/schemas/ReturnPlan"
      }
    },
    "allOf": [
      {
        "if": {
          "properties": {
            "type": {
              "const": "REAR_COMMAND_NODE"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "ground"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "FORWARD_RELAY_NODE"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "air"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "GROUND_CLUSTER_COMMAND_NODE"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "ground"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "AIRBORNE_MISSION_CLUSTER"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "air"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "COMMUNICATION_SATELLITE"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "space"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "GROUND_JAMMER_DETECTION_STATION"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "ground"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "COMMUNICATION_SATELLITE"
            }
          },
          "required": [
            "type"
          ]
        },
        "else": {
          "not": {
            "required": [
              "satelliteType"
            ]
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "AIRBORNE_JAMMER_PLATFORM"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "category": {
              "const": "air"
            }
          }
        }
      }
    ]
  },
  "LaserLinkParameters": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "txApertureDiameterM",
      "rxApertureDiameterM",
      "pulseWidthS",
      "modulation"
    ],
    "properties": {
      "txApertureDiameterM": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "rxApertureDiameterM": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "pulseWidthS": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "modulation": {
        "const": "OOK"
      }
    }
  },
  "LinkParameterField": {
    "type": "string",
    "enum": [
      "frequency",
      "bandwidth",
      "txPower",
      "dataRate",
      "modulation",
      "berThreshold",
      "rxFrequency",
      "rxBandwidth",
      "antennaGain.tx",
      "antennaGain.rx",
      "antennaGainCorrectionDb",
      "noiseFigureDb",
      "txPolarization",
      "rxPolarization"
    ]
  },
  "LinkParameterSource": {
    "oneOf": [
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "kind",
          "sourceId",
          "sourceVersion",
          "fields"
        ],
        "properties": {
          "kind": {
            "const": "EQUIPMENT"
          },
          "sourceId": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sourceVersion": {
            "type": "integer",
            "minimum": 1
          },
          "fields": {
            "type": "array",
            "minItems": 1,
            "maxItems": 15,
            "uniqueItems": true,
            "items": {
              "enum": [
                "bandwidth",
                "txPower",
                "dataRate",
                "modulation",
                "berThreshold"
              ]
            }
          }
        }
      },
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "kind",
          "sourceId",
          "sourceVersion",
          "fields"
        ],
        "properties": {
          "kind": {
            "const": "MASTER_DATA"
          },
          "sourceId": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sourceVersion": {
            "type": "integer",
            "minimum": 1
          },
          "fields": {
            "type": "array",
            "minItems": 1,
            "maxItems": 15,
            "uniqueItems": true,
            "items": {
              "$ref": "#/components/schemas/LinkParameterField"
            }
          },
          "entryKey": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          }
        }
      }
    ]
  },
  "Link": {
    "allOf": [
      {
        "if": {
          "properties": {
            "type": {
              "enum": [
                "SAT",
                "MICROWAVE",
                "DATALINK"
              ]
            }
          }
        },
        "else": {
          "properties": {
            "relayPlatformId": {
              "type": "null"
            }
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "DATALINK"
            }
          }
        },
        "else": {
          "not": {
            "required": [
              "band"
            ]
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "LASER"
            }
          },
          "required": [
            "type"
          ]
        },
        "else": {
          "not": {
            "required": [
              "laser"
            ]
          }
        },
        "then": {
          "not": {
            "required": [
              "inheritPortParameters"
            ]
          }
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "SAT"
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "forwardDataRate": {
              "minimum": 0.128,
              "maximum": 8
            },
            "reverseDataRate": {
              "minimum": 0.064,
              "maximum": 2
            }
          }
        }
      }
    ],
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "type",
      "sourcePlatformId",
      "targetPlatformId",
      "frequency",
      "bandwidth",
      "txPower",
      "antennaGain",
      "modulation",
      "berThreshold",
      "dataRate",
      "direction"
    ],
    "properties": {
      "enabled": {
        "type": "boolean",
        "default": true
      },
      "inheritPortParameters": {
        "type": "boolean",
        "const": true,
        "description": "为 true 时从平台端口读取收发参数，并保留原有链路字段；仅适用于非激光链路。"
      },
      "antennaGainCorrectionDb": {
        "type": "number",
        "default": 0
      },
      "antiJammingGainDb": {
        "type": "number",
        "minimum": 0,
        "default": 0
      },
      "spatialIsolationDb": {
        "type": "number",
        "minimum": 0,
        "default": 0
      },
      "relayPlatformId": {
        "type": [
          "string",
          "null"
        ],
        "minLength": 1
      },
      "band": {
        "type": "string",
        "enum": [
          "C",
          "L"
        ],
        "default": "C",
        "description": "数传波段，仅 DATALINK 使用；缺省为 C 波段。"
      },
      "rxFrequency": {
        "type": "number",
        "exclusiveMinimum": 0,
        "description": "接收频率，单位 MHz；缺省与发射频率相同。"
      },
      "rxBandwidth": {
        "type": "number",
        "exclusiveMinimum": 0,
        "description": "接收带宽，单位 MHz；缺省与发射带宽相同。"
      },
      "txPolarization": {
        "type": "string",
        "enum": [
          "vertical",
          "horizontal"
        ]
      },
      "rxPolarization": {
        "type": "string",
        "enum": [
          "vertical",
          "horizontal"
        ]
      },
      "noiseFigureDb": {
        "type": "number",
        "minimum": 0,
        "maximum": 100,
        "description": "接收机噪声系数，单位 dB；缺省 3 dB（含天通卫星）。"
      },
      "eirpDbw": {
        "type": "number",
        "description": "激光本地留存的 EIRP（dBW），与 PortParameters 同名同义；仅本地留存，不声称已接入执行。"
      },
      "gtDbk": {
        "type": "number",
        "description": "激光本地留存的接收 G/T（dB/K），与 PortParameters 同名同义；仅本地留存，不声称已接入执行。"
      },
      "parameterSource": {
        "$ref": "#/components/schemas/LinkParameterSource",
        "description": "新增或编辑时用户选择的基础数据快照；旧场景可省略。"
      },
      "id": {
        "type": "string",
        "minLength": 1
      },
      "type": {
        "type": "string",
        "enum": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER",
          "FIBER"
        ]
      },
      "sourcePlatformId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "txPower": {
        "type": "number",
        "minimum": 0
      },
      "antennaGain": {
        "$ref": "#/components/schemas/AntennaGain"
      },
      "modulation": {
        "type": "string",
        "enum": [
          "BPSK",
          "QPSK"
        ]
      },
      "berThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "dataRate": {
        "type": "number",
        "minimum": 0
      },
      "laser": {
        "$ref": "#/components/schemas/LaserLinkParameters",
        "description": "仅 LASER 使用；光学波长由 frequency（MHz）换算，通用 modulation 不作为光调制。"
      },
      "direction": {
        "type": "string",
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "forwardDataRate": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "reverseDataRate": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "LinkWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/Link"
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "LASER"
            },
            "enabled": {
              "not": {
                "const": false
              }
            }
          },
          "required": [
            "type"
          ]
        },
        "then": {
          "properties": {
            "laser": {
              "$ref": "#/components/schemas/LaserLinkParameters"
            },
            "txPower": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "dataRate": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          }
        }
      }
    ]
  },
  "Jammer": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "platformId",
      "type",
      "defaultPower",
      "frequency",
      "bandwidth",
      "detectionRange",
      "jammingRange"
    ],
    "properties": {
      "id": {
        "type": "string",
        "minLength": 1
      },
      "platformId": {
        "type": "string",
        "minLength": 1
      },
      "type": {
        "type": "string",
        "enum": [
          "BARRAGE",
          "SPOT",
          "SWEEP"
        ]
      },
      "defaultPower": {
        "type": "number",
        "minimum": 0
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "triggerTimeS": {
        "type": "number",
        "minimum": 0
      },
      "plannedStartFrame": {
        "type": "integer",
        "minimum": 0,
        "description": "计划启动帧序号；须小于 plannedStopFrame。0 为合法显式值。300 启/900 停为示例，不额外乘 5。"
      },
      "plannedStopFrame": {
        "type": "integer",
        "minimum": 0,
        "description": "计划停止帧序号；须大于 plannedStartFrame。缺省表示未配置停止帧。"
      },
      "detectionRange": {
        "type": "number",
        "minimum": 0
      },
      "jammingRange": {
        "type": "number",
        "minimum": 0,
        "description": "干扰有效作用距离（触发半径），单位 m；界面按 km 编辑。"
      },
      "releaseRange": {
        "type": "number",
        "minimum": 0,
        "description": "干扰机离开后的释放距离，单位 m；缺省为干扰范围加 5 海里。"
      },
      "detectionMinimumRange": {
        "type": "number",
        "minimum": 0,
        "description": "自动探测的最小有效距离，必须小于 detectionRange；缺省 1000 m。"
      },
      "detectionDelayS": {
        "type": "number",
        "minimum": 0,
        "description": "干扰延迟，单位 s；未填写时省略，不接受 null。"
      },
      "jammingDurationS": {
        "type": "number",
        "description": "干扰持续时长，单位 s；未填写时省略，不接受 null。",
        "exclusiveMinimum": 0
      },
      "radarFrequency": {
        "type": "number",
        "default": 2400
      },
      "radarBandwidth": {
        "type": "number",
        "exclusiveMinimum": 0,
        "default": 1
      },
      "radarPower": {
        "type": "number",
        "exclusiveMinimum": 0,
        "default": 1000
      },
      "noiseFigureDb": {
        "type": "number",
        "default": 3
      },
      "gtDbk": {
        "type": "number",
        "default": -12
      },
      "eirpDbw": {
        "type": "number",
        "default": 40
      },
      "antennaGainDbi": {
        "type": "number",
        "default": 0
      },
      "txLossDb": {
        "type": "number",
        "default": 0
      },
      "sweepDutyCycle": {
        "type": "number",
        "exclusiveMinimum": 0,
        "maximum": 1,
        "default": 0.1
      }
    }
  },
  "JammingCommand": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "enabled",
      "frequency",
      "bandwidth",
      "power",
      "direction",
      "duration"
    ],
    "properties": {
      "enabled": {
        "type": "boolean"
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "power": {
        "type": "number",
        "minimum": 0
      },
      "direction": {
        "type": "number",
        "minimum": 0,
        "maximum": 360
      },
      "duration": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "JammerState": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "jammerId",
      "enabled",
      "frequency",
      "bandwidth",
      "power",
      "direction",
      "duration",
      "executionStatus",
      "effectiveFrameId",
      "reason"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "enabled": {
        "type": "boolean"
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "power": {
        "type": "number",
        "minimum": 0
      },
      "direction": {
        "type": "number",
        "minimum": 0,
        "maximum": 360
      },
      "duration": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "executionStatus": {
        "const": "SUCCESS"
      },
      "effectiveFrameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "reason": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "Sensor": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "platformId",
      "frequencyRange",
      "detectionRange"
    ],
    "properties": {
      "id": {
        "type": "string",
        "minLength": 1
      },
      "platformId": {
        "type": "string",
        "minLength": 1
      },
      "frequencyRange": {
        "$ref": "#/components/schemas/FrequencyRange"
      },
      "detectionRange": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "OutputConfig": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "directory",
      "writeInterval",
      "linkQualityEnabled",
      "eventsEnabled",
      "linkSwitchEnabled"
    ],
    "properties": {
      "directory": {
        "type": "string",
        "minLength": 1
      },
      "writeInterval": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "linkQualityEnabled": {
        "type": "boolean"
      },
      "eventsEnabled": {
        "type": "boolean"
      },
      "linkSwitchEnabled": {
        "type": "boolean"
      }
    }
  },
  "InformationDemandWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/InformationDemand"
      },
      {
        "properties": {
          "informationType": {
            "type": "string",
            "enum": [
              "态势信息",
              "目标指令",
              "侦察信息",
              "状态信息"
            ]
          }
        }
      }
    ]
  },
    "ScenarioLinkSettingsWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/ScenarioLinkSettings"
      },
      {
        "properties": {
          "enabledTypes": {
            "deprecated": true,
            "description": "仅兼容历史配置；单条链路的 enabled 优先，新配置不再生成此字段。",
            "type": "object",
            "additionalProperties": false,
            "required": [
              "SAT",
              "MICROWAVE",
              "DATALINK",
              "LASER",
              "FIBER"
            ],
            "properties": {
              "SAT": {
                "type": "boolean"
              },
              "MICROWAVE": {
                "type": "boolean"
              },
              "DATALINK": {
                "type": "boolean"
              },
              "LASER": {
                "type": "boolean"
              },
              "FIBER": {
                "type": "boolean"
              }
            }
          }
        }
      }
    ]
  },
  "InformationDemand": {
    "type": "object",
    "additionalProperties": false,
    "if": {
      "required": [
        "linkId"
      ]
    },
    "then": {
      "required": [
        "direction"
      ],
      "properties": {
        "destinationPlatformIds": {
          "maxItems": 1
        }
      }
    },
    "required": [
      "id",
      "sourcePlatformId",
      "destinationPlatformIds",
      "informationType",
      "volumeMb",
      "frequencyHz",
      "priority",
      "maxLatencyMs",
      "minDataRateMbps"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "id": {
        "type": "string",
        "minLength": 1
      },
      "sourcePlatformId": {
        "type": "string",
        "minLength": 1
      },
      "destinationPlatformIds": {
        "type": "array",
        "minItems": 1,
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "informationType": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "description": "读取保留历史业务文本；新建、保存与导入使用 InformationDemandWrite 四枚举。"
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "enabled": {
        "type": "boolean"
      },
      "volumeMb": {
        "type": "number",
        "minimum": 0
      },
      "frequencyHz": {
        "type": "number",
        "minimum": 0
      },
      "priority": {
        "enum": [
          "HIGH",
          "NORMAL"
        ]
      },
      "maxLatencyMs": {
        "type": "number",
        "minimum": 0
      },
      "minDataRateMbps": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "HotLinkParamsWithBusiness": {
    "type": "array",
    "contains": {
      "type": "object",
      "anyOf": [
        {
          "required": [
            "traffics"
          ]
        },
        {
          "required": [
            "trafficTypes"
          ]
        }
      ]
    }
  },
  "ScenarioBusinessRequirement": {
    "description": "场景至少配置一项热链业务，旧场景也可沿用原有信息需求。",
    "anyOf": [
      {
        "required": [
          "informationDemand"
        ],
        "properties": {
          "informationDemand": {
            "minItems": 1
          }
        }
      },
      {
        "required": [
          "linkSettings"
        ],
        "properties": {
          "linkSettings": {
            "required": [
              "hotLinks"
            ],
            "properties": {
              "hotLinks": {
                "anyOf": [
                  {
                    "required": [
                      "forwardParams"
                    ],
                    "properties": {
                      "forwardParams": {
                        "$ref": "#/components/schemas/HotLinkParamsWithBusiness"
                      }
                    }
                  },
                  {
                    "required": [
                      "reverseParams"
                    ],
                    "properties": {
                      "reverseParams": {
                        "$ref": "#/components/schemas/HotLinkParamsWithBusiness"
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      }
    ]
  },
  "HotLinkChainParams": {
    "type": [
      "object",
      "null"
    ],
    "additionalProperties": false,
    "properties": {
      "traffics": {
        "type": "array",
        "minItems": 1,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "trafficType"
          ],
          "properties": {
            "trafficType": {
              "type": "string",
              "enum": [
                "kForwardSituation",
                "kForwardTarget",
                "kReturnReconVideo",
                "kReturnReconStatus"
              ]
            },
            "dataVolumeBits": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "transFrequencyHz": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "rateBps": {
              "type": "number",
              "exclusiveMinimum": 0
            }
          }
        }
      },
      "trafficTypes": {
        "type": "array",
        "minItems": 1,
        "uniqueItems": true,
        "items": {
          "type": "string",
          "enum": [
            "kForwardSituation",
            "kForwardTarget",
            "kReturnReconVideo",
            "kReturnReconStatus"
          ]
        }
      },
      "dataVolumeBits": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "rateBps": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "rateMbps": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "transFrequencyHz": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "ScenarioLinkSettings": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "enabledSatellites",
      "switchCooldownS"
    ],
    "properties": {
      "enabledTypes": {
        "deprecated": true,
        "description": "仅兼容历史配置；单条链路的 enabled 优先，新配置不再生成此字段。",
        "type": "object",
        "additionalProperties": false,
        "required": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER"
        ],
        "properties": {
          "SAT": {
            "type": "boolean"
          },
          "MICROWAVE": {
            "type": "boolean"
          },
          "DATALINK": {
            "type": "boolean"
          },
          "LASER": {
            "type": "boolean"
          },
          "FIBER": {
            "type": "boolean"
          }
        }
      },
      "enabledSatellites": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "TIANTONG"
        ],
        "properties": {
          "TIANTONG": {
            "type": "boolean"
          }
        }
      },
      "switchCooldownS": {
        "type": "number",
        "minimum": 0,
        "default": 5
      },
      "switchStableChecks": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100,
        "default": 3,
        "description": "连续稳定帧数，默认3。显式历史值保留。"
      },
      "switchConsistencyCheck": {
        "type": "boolean",
        "default": true,
        "description": "防抖：稳定窗内候选链路变化时重新计数，确认选路结果一致后才切换。"
      },
            "linkCalc": {
        "type": "object",
        "additionalProperties": false,
        "description": "link_calc 全局阈值与信道编码；缺省时按《与前端字段确认说明》默认值生成。",
        "required": [
          "emergencyThreshold",
          "warningThreshold",
          "valueThresholdBer",
          "jammingRangeKm",
          "channelEncodingScheme"
        ],
        "properties": {
          "emergencyThreshold": {
            "type": "number",
            "exclusiveMinimum": 0,
            "maximum": 1,
            "default": 0.00001
          },
          "warningThreshold": {
            "type": "number",
            "exclusiveMinimum": 0,
            "maximum": 1,
            "default": 0.000001
          },
          "valueThresholdBer": {
            "type": "number",
            "exclusiveMinimum": 0,
            "maximum": 1,
            "default": 1e-7
          },
          "jammingRangeKm": {
            "type": "number",
            "minimum": 0,
            "maximum": 100,
            "default": 30,
            "description": "干扰圈半径，单位 km。"
          },
          "channelEncodingScheme": {
            "type": "number",
            "enum": [
              -1,
              0,
              5,
              6.5,
              3.5,
              8
            ],
            "default": 0,
            "description": "信道编码增益 dB：-1 关闭，0 无编码，5.0/6.5 卷积码，3.5 RS 码，8.0 Turbo 码。"
          },
          "updateIntervalS": {
            "type": "number",
            "exclusiveMinimum": 0,
            "default": 5
          },
          "trafficDistance": {
            "type": "object",
            "additionalProperties": false,
            "description": "链路最大传输距离配置（单位 km），对应 link_calc 的 traffic_distance。",
            "properties": {
              "relayUavKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 60
              },
              "relayRelayKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 200
              },
              "relayCommandKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 240
              },
              "uavCommandKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 240
              },
              "microwaveKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 200
              },
              "laserKm": {
                "type": "number",
                "exclusiveMinimum": 0,
                "default": 40
              }
            }
          }
        }
      },
      "hotLinks": {
        "type": "object",
        "additionalProperties": false,
        "description": "热链配置（全局）；每条热链为首尾相接的链路编号序列。缺省表示未配置，由用户显式添加。",
        "required": [
          "forward",
          "reverse"
        ],
        "properties": {
          "forward": {
            "type": "array",
            "items": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1
              }
            }
          },
          "reverse": {
            "type": "array",
            "items": {
              "type": "array",
              "items": {
                "type": "string",
                "minLength": 1
              }
            }
          },
          "forwardParams": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/HotLinkChainParams"
            }
          },
          "reverseParams": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/HotLinkChainParams"
            }
          }
        }
      },
      "priority": {
        "deprecated": true,
        "writeOnly": true,
        "description": "仅兼容旧场景输入；该字段在导入或保存时丢弃。",
        "type": "array",
        "minItems": 4,
        "maxItems": 5,
        "uniqueItems": true,
        "items": {
          "type": "string",
          "enum": [
            "SAT",
            "MICROWAVE",
            "DATALINK",
            "LASER",
            "FIBER"
          ]
        },
        "allOf": [
          {
            "if": {
              "maxItems": 4
            },
            "then": {
              "items": {
                "enum": [
                  "SAT",
                  "MICROWAVE",
                  "DATALINK",
                  "LASER"
                ]
              }
            }
          }
        ]
      },
      "switchCooldownFrames": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991,
        "default": 10
      },
      "minimumGxbDb": {
        "type": "number",
        "default": 6
      },
      "maximumBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1,
        "default": 0.00001
      },
      "minimumGxbImprovementDb": {
        "type": "number",
        "minimum": 0,
        "default": 3
      },
      "minimumBerImprovementFactor": {
        "type": "number",
        "minimum": 1,
        "default": 10
      },
      "minimumSpatialIsolationDb": {
        "type": "number",
        "minimum": 0,
        "default": 0
      },
      "minimumReceivedPowerDbm": {
        "type": "number",
        "description": "可选设备标定的接收功率失效下限，dBm；不推定默认值。"
      },
      "failureGxbDb": {
        "type": "number"
      },
      "failureBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "messageIntervalS": {
        "type": "number",
        "exclusiveMinimum": 0,
        "default": 5
      }
    }
  },
  "ScenarioConfig": {
    "allOf": [
      {
        "$ref": "#/components/schemas/ScenarioBusinessRequirement"
      }
    ],
    "type": "object",
    "additionalProperties": false,
    "required": [
      "schemaVersion",
      "scenario",
      "platforms",
      "links",
      "jammers",
      "sensors",
      "output",
      "informationDemand"
    ],
    "properties": {
      "linkSettings": {
        "$ref": "#/components/schemas/ScenarioLinkSettings"
      },
      "schemaVersion": {
        "const": "1.0"
      },
      "scenario": {
        "$ref": "#/components/schemas/ScenarioIdentity"
      },
      "platforms": {
        "type": "array",
        "minItems": 1,
        "items": {
          "$ref": "#/components/schemas/Platform"
        },
        "x-max-business-information-nodes": 64,
        "x-min-business-information-nodes": 1,
        "x-business-information-node-types": [
          "REAR_COMMAND_NODE",
          "FORWARD_RELAY_NODE",
          "GROUND_CLUSTER_COMMAND_NODE",
          "AIRBORNE_MISSION_CLUSTER"
        ],
        "x-business-information-node-limits": {
          "REAR_COMMAND_NODE": 1,
          "FORWARD_RELAY_NODE": 2,
          "GROUND_CLUSTER_COMMAND_NODE": 1,
          "AIRBORNE_MISSION_CLUSTER": 61
        },
        "x-supporting-entity-types-excluded-from-capacity": [
          "COMMUNICATION_SATELLITE",
          "GROUND_JAMMER_DETECTION_STATION",
          "AIRBORNE_JAMMER_PLATFORM"
        ]
      },
      "links": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Link"
        }
      },
      "jammers": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Jammer"
        }
      },
      "sensors": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/Sensor"
        }
      },
      "output": {
        "$ref": "#/components/schemas/OutputConfig"
      },
      "informationDemand": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/InformationDemand"
        }
      },
      "jammingEnabled": {
        "type": "boolean"
      },
      "deviceParameters": {
        "$ref": "#/components/schemas/DeviceParameters"
      }
    },
    "x-fixture-path": "$.scenario",
    "x-source": "SRS §1.2.2 and §3.5.3 Table 22; approved frontend baseline V1.1 §6.1"
  },
  "TemplateRoutePoint": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "longitude",
      "latitude",
      "altitude",
      "speed"
    ],
    "properties": {
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "altitude": {
        "type": "number",
        "minimum": 0
      },
      "speed": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "ReturnPlan": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "timeS",
      "waypoints"
    ],
    "properties": {
      "timeS": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "waypoints": {
        "type": "array",
        "minItems": 1,
        "items": {
          "$ref": "#/components/schemas/TemplateRoutePoint"
        }
      }
    }
  },
  "PortParameters": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "txFrequency",
      "txBandwidth",
      "txPower",
      "rxFrequency",
      "rxBandwidth",
      "noiseFigureDb",
      "transferRate"
    ],
    "properties": {
      "txFrequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "txBandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "txPower": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "rxFrequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "rxBandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "noiseFigureDb": {
        "type": "number",
        "minimum": 0
      },
      "transferRate": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "parameterSource": {
        "$ref": "#/components/schemas/PortParameterSource"
      },
      "eirpDbw": {
        "type": "number"
      },
      "gtDbk": {
        "type": "number"
      }
    }
  },
  "PortParameterSource": {
    "oneOf": [
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "kind",
          "sourceId",
          "sourceVersion",
          "fields"
        ],
        "properties": {
          "kind": {
            "const": "EQUIPMENT"
          },
          "sourceId": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sourceVersion": {
            "type": "integer",
            "minimum": 1
          },
          "fields": {
            "type": "array",
            "minItems": 1,
            "maxItems": 3,
            "uniqueItems": true,
            "items": {
              "enum": [
                "bandwidth",
                "txPower",
                "dataRate"
              ]
            }
          }
        }
      },
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "kind",
          "sourceId",
          "sourceVersion",
          "fields"
        ],
        "properties": {
          "kind": {
            "const": "MASTER_DATA"
          },
          "sourceId": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S"
          },
          "sourceVersion": {
            "type": "integer",
            "minimum": 1
          },
          "fields": {
            "type": "array",
            "minItems": 1,
            "maxItems": 7,
            "uniqueItems": true,
            "items": {
              "enum": [
                "frequency",
                "bandwidth",
                "txPower",
                "rxFrequency",
                "rxBandwidth",
                "dataRate",
                "noiseFigureDb"
              ]
            }
          }
        }
      }
    ]
  },
  "CommPortDefinition": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "deviceType",
      "network"
    ],
    "properties": {
      "deviceType": {
        "enum": [
          "WSF_RADIO_TRANSCEIVER",
          "WSF_COMM_TRANSCEIVER"
        ]
      },
      "network": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      }
    }
  },
  "DeviceParameters": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "ports": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "MISSION_UAV_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "microwave_link": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "c_band_uplink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "c_band_downlink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "l_band_uplink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "l_band_downlink": {
                "$ref": "#/components/schemas/PortParameters"
              }
            }
          },
          "COMMAND_VEHICLE_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "c_band_uplink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "c_band_downlink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "l_band_uplink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "l_band_downlink": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "fiber_link": {
                "$ref": "#/components/schemas/PortParameters"
              }
            }
          },
          "REAR_COMM_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link_a": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "sat_link_b": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "microwave_link": {
                "$ref": "#/components/schemas/PortParameters"
              },
              "fiber_link": {
                "$ref": "#/components/schemas/PortParameters"
              }
            }
          },
          "TIAN_TONG_SAT": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link": {
                "$ref": "#/components/schemas/PortParameters"
              }
            }
          }
        }
      },
      "commPorts": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "MISSION_UAV_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "microwave_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "c_band_uplink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "c_band_downlink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "l_band_uplink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "l_band_downlink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "lazer_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              }
            }
          },
          "COMMAND_VEHICLE_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "c_band_uplink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "c_band_downlink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "l_band_uplink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "l_band_downlink": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "fiber_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              }
            }
          },
          "REAR_COMM_PLATFORM": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link_a": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "sat_link_b": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "microwave_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              },
              "fiber_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              }
            }
          },
          "TIAN_TONG_SAT": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "sat_link": {
                "$ref": "#/components/schemas/CommPortDefinition"
              }
            }
          }
        }
      },
      "antennaGains": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "MICRO_UAV_OMNI_ANTENNA": {
            "type": "number"
          },
          "MICRO_REAR_PLATFORM_DIR_ANTENNA": {
            "type": "number"
          },
          "OMNI_ANTENNA_HIGHGAIN": {
            "type": "number"
          },
          "C_BAND_DIRECTIONAL_VEHICLE_ANTENNA": {
            "type": "number"
          },
          "C_BAND_DIRECTIONAL_UAV_ANTENNA": {
            "type": "number"
          },
          "L_BAND_DIRECTIONAL_VEHICLE_ANTENNA": {
            "type": "number"
          },
          "L_BAND_DIRECTIONAL_UAV_ANTENNA": {
            "type": "number"
          },
          "SAT_GROUND_MOBILE_ANTENNA": {
            "type": "number"
          },
          "SAT_SPACE_BEAM_ANTENNA": {
            "type": "number"
          },
          "SAT_UAV_CLUSTER_WIDEBAND_ANTENNA": {
            "type": "number"
          },
          "LASER_COMM_ANTENNA": {
            "type": "number"
          },
          "OMNI_ANTENNA": {
            "type": "number"
          }
        }
      }
    }
  },
  "LinkQualityData": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "time",
      "sourcePlatform",
      "destPlatform",
      "linkType",
      "frequency",
      "bandwidth",
      "distance",
      "txPower",
      "txAntennaGain",
      "rxAntennaGain",
      "pathLoss",
      "jammingPower",
      "receivedPower",
      "snr",
      "modulation",
      "ber",
      "linkStatus",
      "berThreshold",
      "dataRate"
    ],
    "properties": {
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sourcePlatform": {
        "type": "string",
        "minLength": 1
      },
      "destPlatform": {
        "type": "string",
        "minLength": 1
      },
      "linkType": {
        "type": "string",
        "enum": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER",
          "FIBER"
        ]
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "distance": {
        "type": "number",
        "minimum": 0
      },
      "txPower": {
        "type": "number",
        "minimum": 0
      },
      "txAntennaGain": {
        "type": "number"
      },
      "rxAntennaGain": {
        "type": "number"
      },
      "pathLoss": {
        "type": "number"
      },
      "jammingPower": {
        "type": "number"
      },
      "receivedPower": {
        "type": "number"
      },
      "snr": {
        "type": "number"
      },
      "modulation": {
        "type": "string",
        "enum": [
          "BPSK",
          "QPSK"
        ]
      },
      "ber": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "linkStatus": {
        "enum": [
          "UP",
          "DOWN"
        ]
      },
      "berThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "dataRate": {
        "type": "number",
        "minimum": 0
      },
      "jsrDb": {
        "type": "number",
        "description": "干信比（dB）；引擎提供时展示，缺省显示暂无数据。"
      },
      "latencyMs": {
        "type": "number",
        "minimum": 0,
        "description": "端到端时延（ms）；引擎提供时展示。"
      },
      "availabilityPercent": {
        "type": "number",
        "minimum": 0,
        "maximum": 100,
        "description": "链路可用率（%）；引擎提供时展示。"
      }
    },
    "x-source": "SRS §3.5.4"
  },
  "TelemetryLinkRecord": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkId",
      "time",
      "sourcePlatform",
      "destPlatform",
      "linkType",
      "frequency",
      "bandwidth",
      "distance",
      "txPower",
      "txAntennaGain",
      "rxAntennaGain",
      "pathLoss",
      "jammingPower",
      "receivedPower",
      "snr",
      "modulation",
      "coding",
      "qualityModelVersion",
      "ber",
      "linkStatus",
      "berThreshold",
      "dataRate"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sourcePlatform": {
        "type": "string",
        "minLength": 1
      },
      "destPlatform": {
        "type": "string",
        "minLength": 1
      },
      "linkType": {
        "type": "string",
        "enum": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER",
          "FIBER"
        ]
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "distance": {
        "type": "number",
        "minimum": 0
      },
      "txPower": {
        "type": "number",
        "minimum": 0
      },
      "txAntennaGain": {
        "type": "number"
      },
      "rxAntennaGain": {
        "type": "number"
      },
      "pathLoss": {
        "type": "number"
      },
      "jammingPower": {
        "type": "number"
      },
      "receivedPower": {
        "type": "number"
      },
      "snr": {
        "type": "number"
      },
      "modulation": {
        "type": "string",
        "enum": [
          "BPSK",
          "QPSK"
        ]
      },
      "coding": {
        "const": "UNCODED"
      },
      "qualityModelVersion": {
        "type": "string",
        "minLength": 1
      },
      "ber": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "linkStatus": {
        "enum": [
          "UP",
          "DOWN"
        ]
      },
      "berThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "dataRate": {
        "type": "number",
        "minimum": 0
      },
      "jsrDb": {
        "type": "number",
        "description": "干信比（dB）；引擎提供时展示，缺省显示暂无数据。"
      },
      "latencyMs": {
        "type": "number",
        "minimum": 0,
        "description": "端到端时延（ms）；引擎提供时展示。"
      },
      "availabilityPercent": {
        "type": "number",
        "minimum": 0,
        "maximum": 100,
        "description": "链路可用率（%）；引擎提供时展示。"
      },
      "issues": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/ValidationIssue"
        }
      }
    }
  },
  "JammerStatusData": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "time",
      "jammerId",
      "platformId",
      "power",
      "frequency",
      "bandwidth",
      "active"
    ],
    "properties": {
      "time": {
        "type": "number",
        "minimum": 0
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "platformId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatform": {
        "type": "string",
        "minLength": 1
      },
      "power": {
        "type": "number",
        "minimum": 0
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "active": {
        "type": "boolean"
      }
    }
  },
  "PlatformStatus": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "platformId",
      "name",
      "type",
      "longitude",
      "latitude",
      "altitude",
      "speed",
      "linkIds",
      "jammers",
      "updatedAt"
    ],
    "properties": {
      "platformId": {
        "type": "string",
        "minLength": 1
      },
      "name": {
        "type": "string"
      },
      "type": {
        "type": "string",
        "enum": [
          "REAR_COMMAND_NODE",
          "FORWARD_RELAY_NODE",
          "GROUND_CLUSTER_COMMAND_NODE",
          "AIRBORNE_MISSION_CLUSTER",
          "COMMUNICATION_SATELLITE",
          "GROUND_JAMMER_DETECTION_STATION",
          "AIRBORNE_JAMMER_PLATFORM"
        ]
      },
      "longitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180
      },
      "latitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90
      },
      "altitude": {
        "type": "number",
        "minimum": 0
      },
      "speed": {
        "type": "number",
        "minimum": 0
      },
      "linkIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "jammers": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/JammerStatusData"
        }
      },
      "updatedAt": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "SimulationState": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "status",
      "currentTime",
      "totalDuration",
      "processId",
      "progress"
    ],
    "properties": {
      "status": {
        "enum": [
          "IDLE",
          "RUNNING",
          "PAUSED",
          "COMPLETED",
          "ERROR"
        ]
      },
      "currentTime": {
        "type": "number",
        "minimum": 0
      },
      "totalDuration": {
        "type": "number",
        "minimum": 0
      },
      "processId": {
        "type": [
          "integer",
          "null"
        ],
        "minimum": 1
      },
      "progress": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "errorMessage": {
        "type": "string"
      },
      "mode": {
        "enum": [
          "INTERACTIVE_SINGLE",
          "PARAMETER_SCAN",
          "HISTORICAL_REPLAY"
        ]
      },
      "speedMultiplier": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "UiLinkProjection": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkId",
      "frameId",
      "status",
      "canonicalStatus",
      "reason",
      "thresholdVersion",
      "consecutiveFrames",
      "ageMs"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "status": {
        "enum": [
          "UP",
          "DEGRADED",
          "DOWN"
        ]
      },
      "canonicalStatus": {
        "enum": [
          "UP",
          "DOWN"
        ]
      },
      "reason": {
        "type": "string",
        "minLength": 1
      },
      "thresholdVersion": {
        "type": "string",
        "minLength": 1
      },
      "consecutiveFrames": {
        "type": "integer",
        "minimum": 0
      },
      "ageMs": {
        "type": "number",
        "minimum": 0,
        "maximum": 5000
      },
      "jsrThresholdDb": {
        "type": "number"
      },
      "warningBerThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "emergencyBerThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "jitterSuppressed": {
        "type": "boolean"
      }
    }
  },
  "CompositeLossEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkId",
      "freeSpaceLossDb",
      "systemLossDb",
      "obstructionLossDb",
      "interferenceLossDb",
      "totalPathLossDb",
      "noisePowerDbm",
      "effectiveNoiseAndInterferenceDbm",
      "modelVersion"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "freeSpaceLossDb": {
        "type": "number"
      },
      "systemLossDb": {
        "type": "number"
      },
      "obstructionLossDb": {
        "type": "number"
      },
      "interferenceLossDb": {
        "type": "number"
      },
      "totalPathLossDb": {
        "type": "number"
      },
      "noisePowerDbm": {
        "type": "number"
      },
      "effectiveNoiseAndInterferenceDbm": {
        "type": "number"
      },
      "modelVersion": {
        "type": "string",
        "minLength": 1
      },
      "seaMultipathLossDb": {
        "type": "number"
      },
      "atmosphericLossDb": {
        "type": "number"
      },
      "cloudRainLossDb": {
        "type": "number"
      }
    }
  },
  "RouteCandidateEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkId",
      "direction",
      "eligible",
      "jamImpactDb",
      "ber",
      "stabilityFrames",
      "rank",
      "eliminationReason"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "direction": {
        "type": "string",
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "eligible": {
        "type": "boolean"
      },
      "jamImpactDb": {
        "type": "number"
      },
      "ber": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "stabilityFrames": {
        "type": "integer",
        "minimum": 0
      },
      "rank": {
        "type": "integer",
        "minimum": 1
      },
      "eliminationReason": {
        "oneOf": [
          {
            "type": "string",
            "minLength": 1
          },
          {
            "type": "null"
          }
        ]
      }
    }
  },
  "SynchronizationEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "configVersion",
      "engineVersion",
      "uiVersion",
      "effectiveFrameId",
      "effectiveSimulationTime"
    ],
    "properties": {
      "configVersion": {
        "type": "string",
        "minLength": 1
      },
      "engineVersion": {
        "type": "string",
        "minLength": 1
      },
      "uiVersion": {
        "type": "string",
        "minLength": 1
      },
      "effectiveFrameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "effectiveSimulationTime": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "FrameEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "losses",
      "routeCandidates",
      "routeDecisions",
      "synchronization",
      "jammerExecution"
    ],
    "properties": {
      "losses": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/CompositeLossEvidence"
        }
      },
      "routeCandidates": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/RouteCandidateEvidence"
        }
      },
      "synchronization": {
        "$ref": "#/components/schemas/SynchronizationEvidence"
      },
      "jammerExecution": {
        "$ref": "#/components/schemas/JammerExecutionEvidence"
      },
      "routeDecisions": {
        "type": "array",
        "minItems": 0,
        "maxItems": 2,
        "items": {
          "$ref": "#/components/schemas/RouteDecision"
        }
      },
      "jammerExecutions": {
        "type": "array",
        "minItems": 1,
        "items": {
          "$ref": "#/components/schemas/JammerExecutionEvidence"
        },
        "description": "多台干扰执行证据；存在时第一项必须与必填 jammerExecution 深相等，由运行时校验。"
      }
    }
  },
  "TelemetryFrame": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "frameId",
      "taskId",
      "runId",
      "simulationTime",
      "sequence",
      "platforms",
      "links",
      "linkSummaries",
      "uiLinks",
      "eventIds",
      "evidence"
    ],
    "properties": {
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "simulationTime": {
        "type": "number",
        "minimum": 0
      },
      "sequence": {
        "type": "integer",
        "minimum": 1
      },
      "platforms": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/PlatformStatus"
        }
      },
      "links": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/TelemetryLinkRecord"
        }
      },
      "uiLinks": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/UiLinkProjection"
        }
      },
      "eventIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        },
        "uniqueItems": true
      },
      "evidence": {
        "$ref": "#/components/schemas/FrameEvidence"
      },
      "linkSummaries": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/LinkStatusSummary"
        }
      }
    },
    "x-fixture-path": "$.frame"
  },
  "EventRecord": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "eventId",
      "frameId",
      "time",
      "type",
      "dedupeKey"
    ],
    "properties": {
      "eventId": {
        "type": "string",
        "minLength": 1
      },
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sourceRegistryTime": {
        "type": "number",
        "minimum": 0
      },
      "type": {
        "enum": [
          "DETECTION",
          "LINK_SWITCH"
        ]
      },
      "sensorId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "oldLinkId": {
        "type": "string",
        "minLength": 1
      },
      "newLinkId": {
        "type": "string",
        "minLength": 1
      },
      "decision": {
        "enum": [
          "ACCEPTED",
          "REJECTED"
        ]
      },
      "reason": {
        "type": "string"
      },
      "dedupeKey": {
        "type": "string"
      },
      "detectionProbability": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "oldBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "newBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "stabilityFrames": {
        "type": "integer",
        "minimum": 0
      },
      "minimumStableFrames": {
        "type": "integer",
        "minimum": 1
      },
      "hysteresisSatisfied": {
        "type": "boolean"
      },
      "cooldownRemainingS": {
        "type": "number",
        "minimum": 0
      },
      "frequencyMinMHz": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "frequencyMaxMHz": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "detected": {
        "type": "boolean"
      },
      "measuredLongitude": {
        "type": "number",
        "minimum": -180,
        "maximum": 180,
        "description": "ESM 实测目标经度，与同帧平台位置分列区分；缺省表示未提供，不计算猜值。"
      },
      "measuredLatitude": {
        "type": "number",
        "minimum": -90,
        "maximum": 90,
        "description": "ESM 实测目标纬度；缺省表示未提供。"
      },
      "measuredAltitude": {
        "type": "number",
        "description": "ESM 实测目标高度（m）；缺省表示未提供。"
      },
      "actualFrequencyMHz": {
        "type": "number",
        "exclusiveMinimum": 0,
        "description": "目标实际工作频率（MHz），区别于侦测频段 frequencyMinMHz/frequencyMaxMHz。"
      },
      "receivedSignalStrengthDbm": {
        "type": "number",
        "description": "接收信号强度（dBm）；缺省表示未提供。"
      }
    },
    "x-fixture-path": "$.events",
    "allOf": [
      {
        "if": {
          "properties": {
            "type": {
              "const": "DETECTION"
            }
          }
        },
        "then": {
          "required": [
            "sensorId",
            "targetPlatformId",
            "detectionProbability"
          ]
        }
      },
      {
        "if": {
          "properties": {
            "type": {
              "const": "LINK_SWITCH"
            }
          }
        },
        "then": {
          "required": [
            "direction",
            "oldLinkId",
            "newLinkId",
            "oldBer",
            "newBer",
            "stabilityFrames",
            "minimumStableFrames",
            "hysteresisSatisfied",
            "cooldownRemainingS",
            "decision",
            "reason"
          ],
          "not": {
            "anyOf": [
              {
                "required": [
                  "frequencyMinMHz"
                ]
              },
              {
                "required": [
                  "frequencyMaxMHz"
                ]
              },
              {
                "required": [
                  "detected"
                ]
              },
              {
                "required": [
                  "measuredLongitude"
                ]
              },
              {
                "required": [
                  "measuredLatitude"
                ]
              },
              {
                "required": [
                  "measuredAltitude"
                ]
              },
              {
                "required": [
                  "actualFrequencyMHz"
                ]
              },
              {
                "required": [
                  "receivedSignalStrengthDbm"
                ]
              }
            ]
          }
        }
      }
    ],
    "dependentRequired": {
      "frequencyMinMHz": [
        "frequencyMaxMHz"
      ],
      "frequencyMaxMHz": [
        "frequencyMinMHz"
      ]
    },
    "description": "DETECTION frequencyMinMHz and frequencyMaxMHz must both be present or absent; when present frequencyMinMHz <= frequencyMaxMHz. An absent detected means detected; false cannot trigger a closed loop."
  },
  "SimulationRun": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "runId",
      "taskId",
      "scenarioId",
      "uiStatus",
      "canonical",
      "configLocked"
    ],
    "properties": {
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "uiStatus": {
        "enum": [
          "IDLE",
          "RUNNING",
          "PAUSED",
          "STOPPED",
          "COMPLETED",
          "ERROR"
        ]
      },
      "canonical": {
        "$ref": "#/components/schemas/SimulationState"
      },
      "configLocked": {
        "type": "boolean"
      },
      "startedAt": {
        "type": "string",
        "format": "date-time"
      },
      "completedAt": {
        "type": "string",
        "format": "date-time"
      },
      "fileSource": {
        "$ref": "#/components/schemas/PlaybackFileSource"
      },
      "executionSource": {
        "type": "string",
        "enum": [
          "REMOTE_WS"
        ],
        "description": "Local reception lifecycle, not sender execution acknowledgement."
      },
      "engineControl": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "connected",
          "action",
          "delivery"
        ],
        "description": "Local sim_control delivery only. SENT does not acknowledge engine execution or unlock configuration. No wire request ids or invented acknowledgements.",
        "properties": {
          "connected": {
            "type": "boolean"
          },
          "action": {
            "enum": [
              null,
              "pause",
              "resume",
              "stop"
            ]
          },
          "delivery": {
            "enum": [
              "IDLE",
              "SENDING",
              "SENT",
              "UNKNOWN"
            ]
          }
        },
        "allOf": [
          {
            "if": {
              "properties": {
                "delivery": {
                  "const": "IDLE"
                }
              }
            },
            "then": {
              "properties": {
                "action": {
                  "type": "null"
                }
              }
            },
            "else": {
              "properties": {
                "action": {
                  "enum": [
                    "pause",
                    "resume",
                    "stop"
                  ]
                }
              }
            }
          }
        ]
      }
    },
    "x-fixture-path": "$.run"
  },
  "ValidationIssue": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "severity",
      "code",
      "message",
      "fieldPath"
    ],
    "properties": {
      "severity": {
        "enum": [
          "ERROR",
          "WARNING"
        ]
      },
      "code": {
        "type": "string"
      },
      "message": {
        "type": "string"
      },
      "fieldPath": {
        "type": "string"
      }
    }
  },
  "ValidationResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "valid",
      "errors",
      "warnings"
    ],
    "properties": {
      "valid": {
        "type": "boolean"
      },
      "errors": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/ValidationIssue"
        }
      },
      "warnings": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/ValidationIssue"
        }
      }
    }
  },
  "JammerUiExtension": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "jammerId",
      "enabled",
      "direction"
    ],
    "properties": {
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "enabled": {
        "type": "boolean"
      },
      "elevation": {
        "type": "number",
        "minimum": -10,
        "maximum": 60,
        "description": "俯仰角，度；原生映射未核实。"
      },
      "direction": {
        "type": "number",
        "minimum": 0,
        "maximum": 360
      }
    }
  },
  "SensorUiExtension": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "sensorId",
      "type",
      "direction",
      "probability",
      "enabled"
    ],
    "properties": {
      "sensorId": {
        "type": "string",
        "minLength": 1
      },
      "type": {
        "const": "ESM"
      },
      "direction": {
        "oneOf": [
          {
            "const": "OMNI"
          },
          {
            "type": "number",
            "minimum": 0,
            "maximum": 360
          }
        ]
      },
      "probability": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "enabled": {
        "type": "boolean"
      },
      "esm": {
        "$ref": "#/components/schemas/NativeEsmSettings"
      }
    }
  },
  "NativeEsmSettings": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "sensitivityDbw",
      "detectionThresholdDb",
      "dwellTimeS",
      "revisitTimeS"
    ],
    "properties": {
      "sensitivityDbw": {
        "type": "number"
      },
      "detectionThresholdDb": {
        "type": "number"
      },
      "dwellTimeS": {
        "type": "number",
        "minimum": 0
      },
      "revisitTimeS": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "ScenarioUiExtensions": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "jammers",
      "sensors"
    ],
    "properties": {
      "jammers": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/JammerUiExtension"
        }
      },
      "sensors": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/SensorUiExtension"
        }
      }
    }
  },
  "DeleteapiV1ScenariosScenarioIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "ScenarioParameterCatalog": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "equipment",
      "masterData"
    ],
    "properties": {
      "equipment": {
        "$ref": "#/components/schemas/EquipmentParameterList"
      },
      "masterData": {
        "$ref": "#/components/schemas/MasterDataList"
      }
    }
  },
  "GetScenarioParameterCatalogResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioParameterCatalog"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "ScenarioDraft": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "config",
      "uiExtensions",
      "revision",
      "officialLibraryChanged",
      "locked"
    ],
    "properties": {
      "config": {
        "$ref": "#/components/schemas/ScenarioConfig"
      },
      "uiExtensions": {
        "$ref": "#/components/schemas/ScenarioUiExtensions"
      },
      "revision": {
        "type": "integer",
        "minimum": 0
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      },
      "updatedAt": {
        "type": "string",
        "format": "date-time"
      },
      "officialLibraryChanged": {
        "const": false
      },
      "locked": {
        "type": "boolean"
      }
    }
  },
  "ScenarioDraftUpdate": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "config",
      "uiExtensions",
      "expectedRevision"
    ],
    "properties": {
      "config": {
        "$ref": "#/components/schemas/ScenarioConfigWrite"
      },
      "uiExtensions": {
        "$ref": "#/components/schemas/ScenarioUiExtensions"
      },
      "expectedRevision": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "ScenarioTemplate": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "templateId",
      "name",
      "version",
      "official",
      "config",
      "referenceCount"
    ],
    "properties": {
      "uiExtensions": {
        "$ref": "#/components/schemas/ScenarioUiExtensions"
      },
      "templateId": {
        "type": "string",
        "minLength": 1
      },
      "name": {
        "type": "string"
      },
      "version": {
        "type": "string"
      },
      "official": {
        "type": "boolean"
      },
      "config": {
        "$ref": "#/components/schemas/ScenarioConfig"
      },
      "referenceCount": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "ScriptContract": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "scriptId",
      "taskId",
      "scenarioId",
      "configVersion",
      "target",
      "checksum",
      "preview",
      "generatedTime"
    ],
    "properties": {
      "scriptId": {
        "type": "string",
        "minLength": 1
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "configVersion": {
        "type": "string"
      },
      "target": {
        "const": "AFSIM 2.9.0"
      },
      "checksum": {
        "type": "string"
      },
      "preview": {
        "type": "string"
      },
      "generatedTime": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "LocalReportFilter": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "nodeId": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "linkId": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "stage": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "from": {
        "type": "number",
        "minimum": 0
      },
      "to": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "ReportTimeSeriesPoint": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "time",
      "snrDb",
      "ber",
      "interferencePowerDbm"
    ],
    "properties": {
      "time": {
        "type": "number",
        "minimum": 0
      },
      "snrDb": {
        "type": "number"
      },
      "ber": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "interferencePowerDbm": {
        "type": "number"
      }
    }
  },
  "ReportTimeSeries": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkId",
      "sourcePlatformId",
      "targetPlatformId",
      "points"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "sourcePlatformId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "points": {
        "type": "array",
        "minItems": 2,
        "items": {
          "$ref": "#/components/schemas/ReportTimeSeriesPoint"
        }
      }
    }
  },
  "ReportKpis": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "connectivityRate",
      "switchCount",
      "avgBer",
      "avgSnrDb",
      "interferenceDurationS",
      "avgConnectivityDurationS",
      "minSnrDb",
      "maxBer"
    ],
    "properties": {
      "connectivityRate": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "switchCount": {
        "type": "integer",
        "minimum": 0
      },
      "avgBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "avgSnrDb": {
        "type": "number"
      },
      "interferenceDurationS": {
        "type": "number",
        "minimum": 0
      },
      "avgConnectivityDurationS": {
        "type": "number",
        "minimum": 0
      },
      "minSnrDb": {
        "type": "number"
      },
      "maxBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      }
    }
  },
  "Report": {
    "type": "object",
    "additionalProperties": false,
    "allOf": [
      {
        "if": {
          "required": [
            "runId"
          ]
        },
        "then": {
          "required": [
            "timeSeries"
          ]
        }
      },
      {
        "if": {
          "required": [
            "localEvidence"
          ]
        },
        "then": {
          "properties": {
            "classification": {
              "const": "LEVEL_II"
            },
            "reportId": {
              "pattern": "^RPT-LOCAL-[a-f0-9]{64}$"
            }
          },
          "not": {
            "anyOf": [
              {
                "required": [
                  "runId"
                ]
              },
              {
                "required": [
                  "kpis"
                ]
              },
              {
                "required": [
                  "timeSeries"
                ]
              }
            ]
          }
        }
      }
    ],
    "required": [
      "reportId",
      "classification",
      "generatedTime",
      "status"
    ],
    "properties": {
      "reportId": {
        "type": "string",
        "pattern": "^RPT-"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "classification": {
        "enum": [
          "LEVEL_II",
          "LEVEL_III"
        ]
      },
      "generatedTime": {
        "type": "string",
        "format": "date-time"
      },
      "status": {
        "const": "READY"
      },
      "kpis": {
        "$ref": "#/components/schemas/ReportKpis"
      },
      "timeSeries": {
        "type": "array",
        "minItems": 1,
        "items": {
          "$ref": "#/components/schemas/ReportTimeSeries"
        }
      },
      "localEvidence": {
        "$ref": "#/components/schemas/LocalReportEvidence"
      }
    }
  },
  "Replay": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "replayId",
      "runId",
      "state",
      "durationS",
      "currentTimeS",
      "eventIds"
    ],
    "properties": {
      "replayId": {
        "type": "string",
        "pattern": "^REPLAY-"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "state": {
        "enum": [
          "EMPTY",
          "LOADING",
          "PAUSED",
          "PLAYING",
          "SEEKING",
          "COMPLETED",
          "CORRUPT",
          "ERROR"
        ]
      },
      "durationS": {
        "type": "number",
        "minimum": 0
      },
      "currentTimeS": {
        "type": "number",
        "minimum": 0
      },
      "eventIds": {
        "type": "array",
        "items": {
          "type": "string",
          "minLength": 1
        }
      }
    }
  },
  "User": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "userId",
      "username",
      "role",
      "status"
    ],
    "properties": {
      "userId": {
        "type": "string",
        "minLength": 1
      },
      "username": {
        "type": "string",
        "description": "唯一登录账号；兼容既有 username 字段。"
      },
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "status": {
        "enum": [
          "ACTIVE",
          "DISABLED",
          "LOCKED"
        ]
      },
      "lastLoginAt": {
        "type": "string",
        "format": "date-time"
      },
      "displayName": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": "\\S",
        "description": "显示用户名；旧账号默认使用登录账号，更新时省略则保留已有值。"
      }
    }
  },
  "MasterData": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "dataId",
      "kind",
      "version",
      "referenceCount",
      "active"
    ],
    "properties": {
      "dataId": {
        "type": "string",
        "minLength": 1,
        "not": {
          "enum": [
            ".",
            ".."
          ]
        }
      },
      "kind": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "referenceCount": {
        "type": "integer",
        "minimum": 0
      },
      "active": {
        "type": "boolean"
      },
      "content": {
        "$ref": "#/components/schemas/MasterDataContent"
      }
    }
  },
  "BackupRecord": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "backupId",
      "status",
      "checksum",
      "createdAt"
    ],
    "properties": {
      "backupId": {
        "type": "string",
        "minLength": 1
      },
      "status": {
        "enum": [
          "VALID_FIXTURE",
          "INVALID_FIXTURE",
          "VALID",
          "INVALID"
        ]
      },
      "checksum": {
        "type": "string",
        "minLength": 1
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      },
      "format": {
        "enum": [
          "SYSTEM_SQLITE_V1",
          "SYSTEM_SQLITE_V2",
          "MAIN_SQLITE_V1"
        ]
      }
    },
    "allOf": [
      {
        "if": {
          "properties": {
            "status": {
              "enum": [
                "VALID",
                "INVALID"
              ]
            }
          },
          "required": [
            "status"
          ]
        },
        "then": {
          "properties": {
            "checksum": {
              "pattern": "^[A-F0-9]{64}$"
            }
          }
        }
      }
    ]
  },
  "AuditRecord": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "auditId",
      "actor",
      "role",
      "module",
      "action",
      "result",
      "occurredAt",
      "immutableFixture"
    ],
    "properties": {
      "auditId": {
        "type": "string",
        "minLength": 1
      },
      "actor": {
        "type": "string",
        "minLength": 1
      },
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "module": {
        "type": "string",
        "minLength": 1
      },
      "action": {
        "type": "string",
        "minLength": 1
      },
      "objectId": {
        "type": "string",
        "minLength": 1
      },
      "result": {
        "enum": [
          "SUCCESS",
          "DENIED",
          "ERROR"
        ]
      },
      "occurredAt": {
        "type": "string",
        "format": "date-time"
      },
      "immutableFixture": {
        "const": true
      }
    }
  },
  "SystemHealth": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ui",
      "engine",
      "database",
      "channel"
    ],
    "properties": {
      "ui": {
        "const": "HEALTHY"
      },
      "engine": {
        "const": "NOT_CONNECTED_BY_DESIGN"
      },
      "database": {
        "const": "NOT_CONNECTED_BY_DESIGN"
      },
      "channel": {
        "const": "NOT_CONNECTED_BY_DESIGN"
      }
    }
  },
  "ArchiveRecord": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "archiveId",
      "taskId",
      "scenarioId",
      "runId",
      "replayId",
      "reportId",
      "status"
    ],
    "properties": {
      "archiveId": {
        "type": "string",
        "pattern": "^ARCH-"
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "replayId": {
        "type": "string",
        "pattern": "^REPLAY-"
      },
      "reportId": {
        "type": "string",
        "pattern": "^RPT-"
      },
      "status": {
        "const": "INDEXED"
      }
    }
  },
  "Meta": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "requestId",
      "generatedAt",
      "page",
      "pageSize",
      "total"
    ],
    "properties": {
      "requestId": {
        "type": "string"
      },
      "generatedAt": {
        "type": "string",
        "format": "date-time"
      },
      "page": {
        "type": "integer",
        "minimum": 1
      },
      "pageSize": {
        "type": "integer",
        "minimum": 1
      },
      "total": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "ErrorCode": {
    "type": "string",
    "enum": [
      "INVALID_REQUEST",
      "VALIDATION_FAILED",
      "NOT_FOUND",
      "CONFLICT",
      "INVALID_CREDENTIALS",
      "ACCOUNT_LOCKED",
      "PERMISSION_DENIED",
      "LAST_ADMIN_GUARD",
      "CONFIRMATION_REQUIRED",
      "CONFIRMATION_EXPIRED",
      "CONFIG_LOCKED",
      "INVALID_TRANSITION",
      "NODE_LIMIT_EXCEEDED",
      "DUPLICATE_EVENT",
      "VERSION_CONFLICT",
      "FRAME_MISMATCH",
      "HEADER_INVALID",
      "TYPE_INVALID",
      "ENCODING_INVALID",
      "ATOMIC_REPLACE_FAILED",
      "START_FAILED",
      "INTERNAL_ERROR",
      "TIMEOUT",
      "EXIT_NONZERO",
      "CORRUPT_FIXTURE",
      "OUT_OF_RANGE",
      "DEVICE_DISABLED",
      "FILTER_UNSUPPORTED",
      "LOOPBACK_ONLY",
      "TOPIC_FORBIDDEN",
      "SEQUENCE_GAP",
      "INTERNAL_FIXTURE_ERROR"
    ]
  },
  "ErrorDetail": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "code",
      "message",
      "retryable",
      "correlationId"
    ],
    "properties": {
      "code": {
        "$ref": "#/components/schemas/ErrorCode"
      },
      "message": {
        "type": "string"
      },
      "fieldPath": {
        "type": "string"
      },
      "details": {
        "type": [
          "object",
          "array",
          "string",
          "number",
          "boolean",
          "null"
        ]
      },
      "retryable": {
        "type": "boolean"
      },
      "correlationId": {
        "type": "string"
      }
    }
  },
  "ErrorEnvelope": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "error",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": false
      },
      "error": {
        "$ref": "#/components/schemas/ErrorDetail"
      },
      "meta": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "requestId",
          "generatedAt"
        ],
        "properties": {
          "requestId": {
            "type": "string"
          },
          "generatedAt": {
            "type": "string",
            "format": "date-time"
          }
        }
      }
    }
  },
  "LoginRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "username",
      "passwordFixture"
    ],
    "properties": {
      "username": {
        "type": "string",
        "minLength": 1,
        "maxLength": 64,
        "pattern": ".*\\S.*"
      },
      "passwordFixture": {
        "type": "string",
        "minLength": 1,
        "maxLength": 128,
        "writeOnly": true,
        "description": "Legacy wire field name retained for compatibility; carries the entered password, never a fixture selector. Do not log or persist plaintext."
      }
    }
  },
  "AuthResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "authenticated",
      "sessionCreated"
    ],
    "properties": {
      "authenticated": {
        "type": "boolean"
      },
      "principal": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "userId",
          "username",
          "role",
          "permissions"
        ],
        "properties": {
          "userId": {
            "type": "string",
            "minLength": 1
          },
          "username": {
            "type": "string"
          },
          "role": {
            "type": "string",
            "enum": [
              "ADMIN",
              "OPERATOR"
            ]
          },
          "permissions": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "menuPaths": {
            "$ref": "#/components/schemas/MenuPaths"
          },
          "displayName": {
            "type": "string",
            "minLength": 1,
            "maxLength": 64,
            "pattern": "\\S",
            "description": "显示用户名；旧账号默认使用登录账号，更新时省略则保留已有值。"
          }
        }
      },
      "reason": {
        "enum": [
          "INVALID_CREDENTIALS",
          "ACCOUNT_LOCKED"
        ]
      },
      "sessionCreated": {
        "type": "boolean",
        "description": "true for SQLite server sessions; false only for unauthenticated responses or the isolated Mock entry."
      }
    }
  },
  "PermissionSet": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "role",
      "permissions"
    ],
    "properties": {
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "permissions": {
        "type": "array",
        "items": {
          "type": "string"
        },
        "uniqueItems": true
      },
      "menuPaths": {
        "$ref": "#/components/schemas/MenuPaths"
      }
    }
  },
  "CapabilityMetadata": {
    "type": "object",
    "additionalProperties": false,
    "allOf": [
      {
        "if": {
          "properties": {
            "id": {
              "enum": [
                "DSDWRJQTLJS-XQ-FZYXYLLJS-LLJS",
                "DSDWRJQTLJS-XQ-FZYXYLLJS-FHSX",
                "DSDWRJQTLJS-XQ-FZYXYLLJS-SNBER",
                "DSDWRJQTLJS-XQ-FZYXYLLJS-LLZT",
                "DSDWRJQTLJS-XQ-GRYGZ-ESMGL",
                "DSDWRJQTLJS-XQ-LLQHYYX-LLJC",
                "DSDWRJQTLJS-XQ-LLQHYYX-QXL",
                "DSDWRJQTLJS-XQ-LLQHYYX-HXL",
                "DSDWRJQTLJS-XQ-LLQHYYX-QHJY"
              ]
            }
          },
          "required": [
            "id"
          ]
        },
        "then": {
          "properties": {
            "states": {
              "minItems": 5,
              "maxItems": 5,
              "not": {
                "contains": {
                  "const": "EXECUTING"
                }
              }
            }
          }
        },
        "else": {
          "properties": {
            "states": {
              "minItems": 6,
              "maxItems": 6
            }
          }
        }
      }
    ],
    "required": [
      "id",
      "module",
      "name",
      "coverage",
      "destination",
      "states"
    ],
    "properties": {
      "id": {
        "type": "string",
        "pattern": "^DSDWRJQTLJS-XQ-"
      },
      "module": {
        "type": "string"
      },
      "name": {
        "type": "string"
      },
      "coverage": {
        "enum": [
          "INTERACTIVE_UI",
          "VISIBLE_CONTRACT"
        ]
      },
      "destination": {
        "type": "string"
      },
      "states": {
        "type": "array",
        "uniqueItems": true,
        "items": {
          "enum": [
            "LOADING",
            "VALIDATING",
            "EXECUTING",
            "SUCCESS",
            "EMPTY",
            "ERROR"
          ]
        }
      }
    }
  },
  "InterfaceMetadata": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "kind",
      "name",
      "destination"
    ],
    "properties": {
      "id": {
        "type": "string",
        "pattern": "^DSDWRJQTLJS-JK-"
      },
      "kind": {
        "enum": [
          "外部",
          "内部"
        ]
      },
      "name": {
        "type": "string"
      },
      "destination": {
        "type": "string"
      }
    }
  },
  "DecisionMetadata": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "conflict",
      "adopted",
      "effect"
    ],
    "properties": {
      "id": {
        "type": "string",
        "pattern": "^DEC-"
      },
      "conflict": {
        "type": "string"
      },
      "adopted": {
        "type": "string"
      },
      "effect": {
        "type": "string"
      }
    }
  },
  "RouteMetadata": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "path",
      "page",
      "stores",
      "guard"
    ],
    "properties": {
      "path": {
        "type": "string",
        "pattern": "^/"
      },
      "page": {
        "type": "string"
      },
      "stores": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "guard": {
        "type": "string"
      }
    }
  },
  "ContractDescriptor": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "name",
      "version",
      "sourceRef",
      "fields"
    ],
    "properties": {
      "name": {
        "type": "string"
      },
      "version": {
        "type": "string"
      },
      "sourceRef": {
        "type": "string"
      },
      "fields": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  },
  "ImportResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "imported",
      "rejected",
      "drafts"
    ],
    "properties": {
      "imported": {
        "type": "integer",
        "minimum": 0
      },
      "rejected": {
        "type": "integer",
        "minimum": 0
      },
      "drafts": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/ScenarioDraft"
        }
      }
    }
  },
  "DeleteResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "deleted",
      "objectId"
    ],
    "properties": {
      "deleted": {
        "type": "boolean"
      },
      "objectId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "ReportExportResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "reportId",
      "generated",
      "status",
      "watermark",
      "verifiedAt"
    ],
    "properties": {
      "reportId": {
        "type": "string",
        "pattern": "^RPT-"
      },
      "generated": {
        "const": false
      },
      "status": {
        "const": "FIXTURE_SUCCESS"
      },
      "watermark": {
        "type": "string"
      },
      "verifiedAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "ConfirmationContext": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "confirmationId",
      "state",
      "actor",
      "role",
      "createdAt",
      "expiresAt"
    ],
    "properties": {
      "confirmationId": {
        "type": "string",
        "minLength": 1
      },
      "state": {
        "enum": [
          "CLOSED",
          "AWAITING_CONFIRMATION",
          "CONFIRMED",
          "CANCELLED",
          "EXPIRED",
          "ERROR"
        ]
      },
      "actor": {
        "type": "string",
        "minLength": 1
      },
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      },
      "expiresAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "RestoreResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "prebackupId",
      "integrityValid",
      "progress",
      "result",
      "rolledBack",
      "generated"
    ],
    "properties": {
      "prebackupId": {
        "type": "string",
        "minLength": 1
      },
      "integrityValid": {
        "type": "boolean"
      },
      "progress": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      },
      "result": {
        "enum": [
          "SUCCESS",
          "FAILURE"
        ]
      },
      "rolledBack": {
        "type": "boolean"
      },
      "generated": {
        "type": "boolean"
      }
    }
  },
  "AuditExportResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "objectId",
      "generated",
      "classification",
      "watermark",
      "verifiedAt",
      "fileName",
      "content",
      "recordCount"
    ],
    "properties": {
      "objectId": {
        "const": "AUDIT-LOG"
      },
      "generated": {
        "const": true
      },
      "classification": {
        "const": "INTERNAL"
      },
      "watermark": {
        "type": "string",
        "minLength": 1
      },
      "verifiedAt": {
        "type": "string",
        "format": "date-time"
      },
      "fileName": {
        "type": "string",
        "pattern": "^operation_audit_[0-9]{14}_[A-Za-z0-9_-]+\\.txt$"
      },
      "content": {
        "type": "string",
        "minLength": 1
      },
      "recordCount": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "AuditDeleteRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "auditIds"
    ],
    "properties": {
      "auditIds": {
        "type": "array",
        "minItems": 1,
        "maxItems": 100,
        "uniqueItems": true,
        "items": {
          "type": "string",
          "minLength": 1
        }
      }
    }
  },
  "AuditDeleteResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "deletedIds"
    ],
    "properties": {
      "deletedIds": {
        "type": "array",
        "minItems": 1,
        "maxItems": 100,
        "uniqueItems": true,
        "items": {
          "type": "string",
          "minLength": 1
        }
      }
    }
  },
  "ExportStatus": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "objectId",
      "generated",
      "classification",
      "watermark",
      "verifiedAt"
    ],
    "properties": {
      "objectId": {
        "type": "string",
        "minLength": 1
      },
      "generated": {
        "const": false
      },
      "classification": {
        "enum": [
          "INTERNAL",
          "LEVEL_II",
          "LEVEL_III"
        ]
      },
      "watermark": {
        "type": "string"
      },
      "verifiedAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "ResetResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "requestId",
      "generatedAt",
      "nextSequence"
    ],
    "properties": {
      "requestId": {
        "const": "REQ-RESET-001"
      },
      "generatedAt": {
        "type": "string",
        "format": "date-time"
      },
      "nextSequence": {
        "const": 1
      }
    }
  },
  "ScenarioList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/ScenarioDraft"
    }
  },
  "TemplateList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/ScenarioTemplate"
    }
  },
  "SimulationRunList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/SimulationRun"
    }
  },
  "EventList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/EventRecord"
    }
  },
  "ReportList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/Report"
    }
  },
  "ReplayList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/Replay"
    }
  },
  "MasterDataList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/MasterData"
    }
  },
  "UserList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/User"
    }
  },
  "AuditList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/AuditRecord"
    }
  },
  "ArchiveList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/ArchiveRecord"
    }
  },
  "CapabilityMetadataList": {
    "type": "array",
    "minItems": 29,
    "maxItems": 29,
    "items": {
      "$ref": "#/components/schemas/CapabilityMetadata"
    }
  },
  "InterfaceMetadataList": {
    "type": "array",
    "minItems": 7,
    "maxItems": 7,
    "items": {
      "$ref": "#/components/schemas/InterfaceMetadata"
    }
  },
  "DecisionMetadataList": {
    "type": "array",
    "minItems": 8,
    "maxItems": 8,
    "items": {
      "$ref": "#/components/schemas/DecisionMetadata"
    }
  },
  "RouteMetadataList": {
    "type": "array",
    "minItems": 10,
    "maxItems": 10,
    "items": {
      "$ref": "#/components/schemas/RouteMetadata"
    }
  },
  "FrontendContractList": {
    "type": "array",
    "minItems": 5,
    "maxItems": 5,
    "items": {
      "$ref": "#/components/schemas/ContractDescriptor"
    }
  },
  "CsvContractList": {
    "type": "array",
    "minItems": 5,
    "maxItems": 5,
    "items": {
      "$ref": "#/components/schemas/ContractDescriptor"
    }
  },
  "ScenarioValidationRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "config"
    ],
    "properties": {
      "config": {
        "$ref": "#/components/schemas/ScenarioConfig"
      }
    }
  },
  "MutationRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "expectedRevision"
    ],
    "properties": {
      "expectedRevision": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "ScenarioImportRequest": {
    "additionalProperties": false,
    "properties": {
      "items": {
        "items": {
          "oneOf": [
            {
              "$ref": "#/components/schemas/ScenarioImportConfig"
            },
            {
              "additionalProperties": false,
              "properties": {
                "config": {
                  "$ref": "#/components/schemas/ScenarioImportConfig"
                },
                "format": {
                  "const": "wrj.scenario.snapshot"
                },
                "uiExtensions": {
                  "$ref": "#/components/schemas/ScenarioUiExtensions"
                },
                "version": {
                  "maximum": 1.7976931348623157e+308,
                  "minimum": 0,
                  "type": "integer"
                }
              },
              "required": [
                "format",
                "version",
                "config",
                "uiExtensions"
              ],
              "type": "object"
            }
          ]
        },
        "maxItems": 1,
        "minItems": 1,
        "type": "array"
      }
    },
    "required": [
      "items"
    ],
    "type": "object"
  },
  "TemplateMutationRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "name",
      "config"
    ],
    "properties": {
      "uiExtensions": {
        "$ref": "#/components/schemas/ScenarioUiExtensions"
      },
      "name": {
        "type": "string",
        "minLength": 1
      },
      "config": {
        "$ref": "#/components/schemas/ScenarioConfigWrite"
      }
    }
  },
  "CopyTemplateRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "name"
    ],
    "properties": {
      "name": {
        "type": "string",
        "minLength": 1
      },
      "scenarioId": {
        "type": "string",
        "minLength": 1,
        "pattern": "^SCN-"
      }
    }
  },
  "ScriptPreviewRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "scenarioId"
    ],
    "properties": {
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "warningConfirmationId": {
        "type": "string",
        "minLength": 1
      }
    },
    "description": "warningConfirmationId is required by business validation when the latest result contains WARNING and no ERROR. ERROR always blocks preview."
  },
  "PreflightRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "checksum"
    ],
    "properties": {
      "checksum": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "PlaybackFileSource": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "eventSha256",
      "positionSha256"
    ],
    "properties": {
      "eventSha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "positionSha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      }
    }
  },
  "SimulationCreateRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "scenarioId"
    ],
    "properties": {
      "referenceScenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "fileSource": {
        "$ref": "#/components/schemas/PlaybackFileSource"
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      }
    }
  },
  "SimulationCommand": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "command"
    ],
    "properties": {
      "command": {
        "enum": [
          "START",
          "PAUSE",
          "RESUME",
          "STEP",
          "STOP",
          "SET_SPEED"
        ]
      },
      "mode": {
        "enum": [
          "INTERACTIVE_SINGLE",
          "PARAMETER_SCAN",
          "HISTORICAL_REPLAY"
        ]
      },
      "speedMultiplier": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "stepCount": {
        "const": 1
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    },
    "description": "START requires mode; SET_SPEED requires speedMultiplier; STEP requires stepCount=1; STOP requires a valid SIMULATION_STOP confirmation. In REMOTE_WS mode it sends stop when available and ends local reception after archive finalization; sender execution remains unconfirmed."
  },
  "ReportExportRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "reportId",
      "format"
    ],
    "properties": {
      "reportId": {
        "type": "string",
        "pattern": "^RPT-"
      },
      "format": {
        "enum": [
          "HTML",
          "PDF",
          "CSV"
        ]
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      },
      "qualitySha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      }
    }
  },
  "ConfirmationRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "action",
      "objectId"
    ],
    "properties": {
      "action": {
        "enum": [
          "SCENARIO_WARNING_CONTINUE",
          "OFFICIAL_TEMPLATE_DELETE",
          "SIMULATION_STOP",
          "BACKUP_RESTORE",
          "FULL_CONFIG_EXPORT",
          "AUDIT_EXPORT",
          "MASTER_DATA_DELETE"
        ]
      },
      "objectId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "ConfirmRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "confirm"
    ],
    "properties": {
      "confirm": {
        "const": true
      }
    }
  },
  "ReplayCommand": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "command"
    ],
    "properties": {
      "command": {
        "enum": [
          "PLAY",
          "PAUSE",
          "SEEK",
          "STEP_FORWARD",
          "STEP_BACK",
          "SPEED"
        ]
      },
      "value": {
        "type": "number"
      }
    }
  },
  "MasterDataRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "operation",
      "data"
    ],
    "properties": {
      "operation": {
        "enum": [
          "CREATE",
          "UPDATE",
          "DELETE"
        ]
      },
      "data": {
        "$ref": "#/components/schemas/MasterDataWrite"
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "UserRoleCommand": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "operation",
      "user"
    ],
    "properties": {
      "operation": {
        "enum": [
          "CREATE",
          "UPDATE",
          "DELETE",
          "ENABLE",
          "DISABLE"
        ]
      },
      "user": {
        "$ref": "#/components/schemas/User"
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      },
      "password": {
        "type": "string",
        "minLength": 6,
        "maxLength": 32,
        "writeOnly": true,
        "description": "Required when creating a SQLite account; never returned in User."
      }
    },
    "allOf": [
      {
        "if": {
          "required": [
            "password"
          ]
        },
        "then": {
          "properties": {
            "operation": {
              "const": "CREATE"
            }
          }
        }
      }
    ]
  },
  "AuditRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [],
    "properties": {
      "from": {
        "type": "string",
        "format": "date-time"
      },
      "to": {
        "type": "string",
        "format": "date-time"
      },
      "actor": {
        "type": "string",
        "minLength": 1
      },
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "module": {
        "type": "string",
        "minLength": 1
      },
      "action": {
        "type": "string",
        "minLength": 1
      },
      "result": {
        "enum": [
          "SUCCESS",
          "DENIED",
          "ERROR"
        ]
      },
      "export": {
        "type": "boolean"
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "BackupRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "operation",
      "confirmationId"
    ],
    "properties": {
      "operation": {
        "const": "BACKUP"
      },
      "backupId": {
        "type": "string",
        "minLength": 1
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      }
    }
  },
  "RestoreRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "operation",
      "backupId",
      "confirmationId"
    ],
    "properties": {
      "operation": {
        "const": "RESTORE"
      },
      "backupId": {
        "type": "string",
        "minLength": 1
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "FullConfigExportRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "format",
      "confirmationId"
    ],
    "properties": {
      "format": {
        "const": "JSON"
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "ResetRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "confirm"
    ],
    "properties": {
      "confirm": {
        "const": true
      }
    }
  },
  "FixtureValidationLink": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "openApiDocument",
      "rootSchema",
      "typeContract",
      "fixturePaths",
      "requiredEvidence"
    ],
    "properties": {
      "openApiDocument": {
        "const": "mock-api.openapi.yaml"
      },
      "rootSchema": {
        "const": "#/components/schemas/DeterministicFixtures"
      },
      "typeContract": {
        "const": "domain-models.ts#DeterministicFixtureSet"
      },
      "fixturePaths": {
        "type": "object",
        "additionalProperties": {
          "type": "string"
        }
      },
      "requiredEvidence": {
        "type": "array",
        "items": {
          "type": "string"
        }
      }
    }
  },
  "ScenarioTemplateIndex": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "templateId",
      "scenarioId",
      "name",
      "version",
      "official",
      "referenceCount"
    ],
    "properties": {
      "templateId": {
        "type": "string",
        "minLength": 1
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "name": {
        "type": "string"
      },
      "version": {
        "type": "string"
      },
      "official": {
        "type": "boolean"
      },
      "referenceCount": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "FileArchiveFixture": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "fileId",
      "taskId",
      "contract",
      "status",
      "createdAt"
    ],
    "properties": {
      "fileId": {
        "type": "string",
        "minLength": 1
      },
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "contract": {
        "enum": [
          "link_quality.csv",
          "events.csv",
          "link_switch.csv"
        ]
      },
      "status": {
        "const": "VALID_FIXTURE"
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "TaskFixture": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "scenarioId",
      "configVersion",
      "scriptId",
      "createdAt"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "scenarioId": {
        "type": "string",
        "pattern": "^SCN-"
      },
      "configVersion": {
        "type": "string"
      },
      "scriptId": {
        "type": "string",
        "minLength": 1
      },
      "createdAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "ResetFixture": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "method",
      "path",
      "requestId",
      "responseGeneratedAt",
      "nextSequence"
    ],
    "properties": {
      "method": {
        "const": "POST"
      },
      "path": {
        "const": "/api/v1/reset"
      },
      "requestId": {
        "const": "REQ-RESET-001"
      },
      "responseGeneratedAt": {
        "type": "string",
        "format": "date-time"
      },
      "nextSequence": {
        "const": 1
      }
    }
  },
  "Clock": {
    "type": "object",
    "additionalProperties": {
      "type": "string",
      "format": "date-time"
    }
  },
  "ScenarioCoverageFixture": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "businessNodeTypes",
      "supportingEntityTypes",
      "acceptedBusinessNodeCount",
      "rejectedBusinessNodeCount",
      "rejection",
      "linkTypes",
      "jammerTypes",
      "minimumInformationDemandCount"
    ],
    "properties": {
      "businessNodeTypes": {
        "type": "array",
        "minItems": 4,
        "maxItems": 4,
        "uniqueItems": true,
        "items": {
          "enum": [
            "REAR_COMMAND_NODE",
            "FORWARD_RELAY_NODE",
            "GROUND_CLUSTER_COMMAND_NODE",
            "AIRBORNE_MISSION_CLUSTER"
          ]
        }
      },
      "supportingEntityTypes": {
        "type": "array",
        "minItems": 2,
        "maxItems": 2,
        "uniqueItems": true,
        "items": {
          "enum": [
            "COMMUNICATION_SATELLITE",
            "GROUND_JAMMER_DETECTION_STATION",
            "AIRBORNE_JAMMER_PLATFORM"
          ]
        }
      },
      "acceptedBusinessNodeCount": {
        "const": 50
      },
      "rejectedBusinessNodeCount": {
        "const": 51
      },
      "rejection": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "code",
          "fieldPath",
          "mutationApplied"
        ],
        "properties": {
          "code": {
            "const": "NODE_LIMIT_EXCEEDED"
          },
          "fieldPath": {
            "const": "platforms"
          },
          "mutationApplied": {
            "const": false
          }
        }
      },
      "linkTypes": {
        "type": "array",
        "minItems": 4,
        "maxItems": 4,
        "uniqueItems": true,
        "items": {
          "enum": [
            "SAT",
            "MICROWAVE",
            "DATALINK",
            "LASER",
            "FIBER"
          ]
        }
      },
      "jammerTypes": {
        "type": "array",
        "minItems": 2,
        "maxItems": 2,
        "uniqueItems": true,
        "items": {
          "enum": [
            "BARRAGE",
            "SPOT",
            "SWEEP"
          ]
        }
      },
      "minimumInformationDemandCount": {
        "const": 1
      }
    }
  },
  "DeterministicFixtures": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "schemaVersion",
      "fixtureVersion",
      "epoch",
      "clock",
      "principals",
      "templates",
      "fileArchives",
      "masterData",
      "backups",
      "audit",
      "diagnostics",
      "scenarioCoverage",
      "scenario",
      "task",
      "script",
      "run",
      "frame",
      "events",
      "replay",
      "report",
      "archive",
      "reset",
      "validation",
      "metadata",
      "contracts"
    ],
    "properties": {
      "schemaVersion": {
        "const": "1.0"
      },
      "fixtureVersion": {
        "type": "string"
      },
      "epoch": {
        "type": "string",
        "format": "date-time"
      },
      "clock": {
        "$ref": "#/components/schemas/Clock"
      },
      "principals": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/User"
        }
      },
      "templates": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/ScenarioTemplateIndex"
        }
      },
      "fileArchives": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/FileArchiveFixture"
        }
      },
      "masterData": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/MasterData"
        }
      },
      "backups": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/BackupRecord"
        }
      },
      "audit": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/AuditRecord"
        }
      },
      "diagnostics": {
        "$ref": "#/components/schemas/SystemHealth"
      },
      "scenarioCoverage": {
        "$ref": "#/components/schemas/ScenarioCoverageFixture"
      },
      "scenario": {
        "$ref": "#/components/schemas/ScenarioConfig"
      },
      "task": {
        "$ref": "#/components/schemas/TaskFixture"
      },
      "script": {
        "$ref": "#/components/schemas/ScriptContract"
      },
      "run": {
        "$ref": "#/components/schemas/SimulationRun"
      },
      "frame": {
        "$ref": "#/components/schemas/TelemetryFrame"
      },
      "events": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EventRecord"
        }
      },
      "replay": {
        "$ref": "#/components/schemas/Replay"
      },
      "report": {
        "$ref": "#/components/schemas/Report"
      },
      "archive": {
        "$ref": "#/components/schemas/ArchiveRecord"
      },
      "reset": {
        "$ref": "#/components/schemas/ResetFixture"
      },
      "validation": {
        "$ref": "#/components/schemas/FixtureValidationLink"
      },
      "metadata": {
        "$ref": "#/components/schemas/FixtureMetadata"
      },
      "contracts": {
        "$ref": "#/components/schemas/FixtureContracts"
      }
    },
    "x-fixture-document": "deterministic-fixtures.json",
    "x-type-contract": "domain-models.ts#DeterministicFixtureSet"
  },
  "PostapiV1AuthLoginRequest": {
    "$ref": "#/components/schemas/LoginRequest"
  },
  "PostapiV1AuthLoginResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuthResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AuthPermissionsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/PermissionSet"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1MetaCapabilitiesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/CapabilityMetadataList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1MetaInterfacesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/InterfaceMetadataList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1MetaDecisionsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DecisionMetadataList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1MetaRoutesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/RouteMetadataList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ScenariosResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScenariosRequest": {
    "$ref": "#/components/schemas/ScenarioDraftUpdate"
  },
  "PostapiV1ScenariosResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ScenariosScenarioIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1ScenariosScenarioIdRequest": {
    "$ref": "#/components/schemas/ScenarioDraftUpdate"
  },
  "PutapiV1ScenariosScenarioIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScenariosScenarioIdValidateRequest": {
    "$ref": "#/components/schemas/ScenarioValidationRequest"
  },
  "PostapiV1ScenariosScenarioIdValidateResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ValidationResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScenariosScenarioIdUndoRequest": {
    "$ref": "#/components/schemas/MutationRequest"
  },
  "PostapiV1ScenariosScenarioIdUndoResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScenariosScenarioIdResetRequest": {
    "$ref": "#/components/schemas/MutationRequest"
  },
  "PostapiV1ScenariosScenarioIdResetResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScenariosImportRequest": {
    "$ref": "#/components/schemas/ScenarioImportRequest"
  },
  "PostapiV1ScenariosImportResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ImportResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1TemplatesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/TemplateList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1TemplatesRequest": {
    "$ref": "#/components/schemas/TemplateMutationRequest"
  },
  "PostapiV1TemplatesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioTemplate"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1TemplatesTemplateIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioTemplate"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1TemplatesTemplateIdRequest": {
    "$ref": "#/components/schemas/TemplateMutationRequest"
  },
  "PutapiV1TemplatesTemplateIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioTemplate"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "DeleteapiV1TemplatesTemplateIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1TemplatesTemplateIdCopyRequest": {
    "$ref": "#/components/schemas/CopyTemplateRequest"
  },
  "PostapiV1TemplatesTemplateIdCopyResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScenarioDraft"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScriptsPreviewRequest": {
    "$ref": "#/components/schemas/ScriptPreviewRequest"
  },
  "PostapiV1ScriptsPreviewResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ScriptContract"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ScriptsScriptIdPreflightRequest": {
    "$ref": "#/components/schemas/PreflightRequest"
  },
  "PostapiV1ScriptsScriptIdPreflightResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ValidationResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ContractsScenarioConfigResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ContractDescriptor"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ContractsFrontendTypesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/FrontendContractList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ContractsCsvResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/CsvContractList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1SimulationsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SimulationRunList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1SimulationsRequest": {
    "$ref": "#/components/schemas/SimulationCreateRequest"
  },
  "PostapiV1SimulationsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SimulationRun"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1SimulationsRunIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SimulationRun"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1SimulationsRunIdCommandsRequest": {
    "$ref": "#/components/schemas/SimulationCommand"
  },
  "PostapiV1SimulationsRunIdCommandsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SimulationRun"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1TasksTaskIdJammersJammerIdCommandsRequest": {
    "$ref": "#/components/schemas/JammingCommand"
  },
  "PostapiV1TasksTaskIdJammersJammerIdCommandsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/JammerState"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1SimulationsRunIdFramesFrameIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/TelemetryFrame"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1SimulationsRunIdEventsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/EventList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1SimulationsRunIdEventsRequest": {
    "$ref": "#/components/schemas/ClosedLoopContext"
  },
  "PostapiV1SimulationsRunIdEventsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/JammingDecision"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ReportsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ReportList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ReportsReportIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/Report"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ReportsReportIdExportRequest": {
    "$ref": "#/components/schemas/ReportExportRequest"
  },
  "PostapiV1ReportsReportIdExportResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ReportExportOutcome"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ConfirmationsRequest": {
    "$ref": "#/components/schemas/ConfirmationRequest"
  },
  "PostapiV1ConfirmationsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ConfirmationContext"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ConfirmationsConfirmationIdRequest": {
    "$ref": "#/components/schemas/ConfirmRequest"
  },
  "PostapiV1ConfirmationsConfirmationIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ConfirmationContext"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ReplaysResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ReplayList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1ReplaysReplayIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/Replay"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ReplaysReplayIdCommandsRequest": {
    "$ref": "#/components/schemas/ReplayCommand"
  },
  "PostapiV1ReplaysReplayIdCommandsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/Replay"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminMasterDataResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterDataList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminMasterDataRequest": {
    "$ref": "#/components/schemas/MasterDataRequest"
  },
  "PostapiV1AdminMasterDataResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterData"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminMasterDataDataIdRequest": {
    "$ref": "#/components/schemas/MasterDataRequest"
  },
  "PutapiV1AdminMasterDataDataIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterData"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "DeleteapiV1AdminMasterDataDataIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminUsersResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/UserList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminUsersRequest": {
    "$ref": "#/components/schemas/UserRoleCommand"
  },
  "PostapiV1AdminUsersResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/User"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminUsersUserIdRequest": {
    "$ref": "#/components/schemas/UserRoleCommand"
  },
  "PutapiV1AdminUsersUserIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/User"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "DeleteapiV1AdminUsersUserIdResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/DeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminAuditResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuditList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminAuditExportRequest": {
    "$ref": "#/components/schemas/AuditExportRequest"
  },
  "PostapiV1AdminAuditExportResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuditExportResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminAuditDeleteRequest": {
    "$ref": "#/components/schemas/AuditDeleteRequest"
  },
  "PostapiV1AdminAuditDeleteResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuditDeleteResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminBackupRequest": {
    "$ref": "#/components/schemas/BackupRequest"
  },
  "PostapiV1AdminBackupResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/BackupRecord"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminRestoreRequest": {
    "$ref": "#/components/schemas/RestoreRequest"
  },
  "PostapiV1AdminRestoreResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/RestoreResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminHealthResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SystemHealth"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminArchivesResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ArchiveList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1ResetRequest": {
    "$ref": "#/components/schemas/ResetRequest"
  },
  "PostapiV1ResetResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ResetResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AdminConfigExportRequest": {
    "$ref": "#/components/schemas/FullConfigExportRequest"
  },
  "PostapiV1AdminConfigExportResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/ExportStatus"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "JammerExecutionEvidence": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "jammerId",
      "targetPlatformId",
      "power",
      "frequency",
      "bandwidth",
      "startTime",
      "duration",
      "reason"
    ],
    "properties": {
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "power": {
        "type": "number",
        "minimum": 0
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "startTime": {
        "type": "number",
        "minimum": 0
      },
      "duration": {
        "type": "number",
        "minimum": 0
      },
      "reason": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "AuditExportRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "export",
      "confirmationId"
    ],
    "properties": {
      "from": {
        "type": "string",
        "format": "date-time"
      },
      "to": {
        "type": "string",
        "format": "date-time"
      },
      "actor": {
        "type": "string",
        "minLength": 1
      },
      "role": {
        "type": "string",
        "enum": [
          "ADMIN",
          "OPERATOR"
        ]
      },
      "module": {
        "type": "string",
        "minLength": 1
      },
      "action": {
        "type": "string",
        "minLength": 1
      },
      "result": {
        "type": "string",
        "enum": [
          "SUCCESS",
          "DENIED",
          "ERROR"
        ]
      },
      "export": {
        "const": true
      },
      "confirmationId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "LinkStatusSummary": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "linkKey",
      "sourcePlatform",
      "destPlatform",
      "linkType",
      "currentSnr",
      "currentBer",
      "status",
      "updatedAt"
    ],
    "properties": {
      "linkKey": {
        "type": "string",
        "minLength": 1
      },
      "sourcePlatform": {
        "type": "string",
        "minLength": 1
      },
      "destPlatform": {
        "type": "string",
        "minLength": 1
      },
      "linkType": {
        "type": "string",
        "enum": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER",
          "FIBER"
        ]
      },
      "currentSnr": {
        "type": "number"
      },
      "currentBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "status": {
        "type": "string",
        "enum": [
          "UP",
          "DOWN"
        ]
      },
      "updatedAt": {
        "type": "number",
        "minimum": 0
      }
    },
    "x-source": "SRS §3.5.4"
  },
  "FixtureMetadata": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "capabilities",
      "interfaces",
      "decisions",
      "routes"
    ],
    "properties": {
      "capabilities": {
        "$ref": "#/components/schemas/CapabilityMetadataList"
      },
      "interfaces": {
        "$ref": "#/components/schemas/InterfaceMetadataList"
      },
      "decisions": {
        "$ref": "#/components/schemas/DecisionMetadataList"
      },
      "routes": {
        "$ref": "#/components/schemas/RouteMetadataList"
      }
    }
  },
  "FixtureContracts": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "scenarioConfig",
      "frontendTypes",
      "csv"
    ],
    "properties": {
      "scenarioConfig": {
        "$ref": "#/components/schemas/ContractDescriptor"
      },
      "frontendTypes": {
        "$ref": "#/components/schemas/FrontendContractList"
      },
      "csv": {
        "$ref": "#/components/schemas/CsvContractList"
      }
    }
  },
  "RouteDecision": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "runId",
      "frameId",
      "simulationTime",
      "direction",
      "selectedLinkId",
      "previousLinkId",
      "strategy",
      "metric",
      "minimumStableFrames",
      "hysteresisThreshold",
      "reason"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "simulationTime": {
        "type": "number",
        "minimum": 0
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "selectedLinkId": {
        "type": "string",
        "minLength": 1
      },
      "previousLinkId": {
        "type": "string",
        "minLength": 1
      },
      "strategy": {
        "enum": [
          "MIN_JAM_IMPACT",
          "MIN_BER_WITH_HYSTERESIS"
        ]
      },
      "metric": {
        "type": "number"
      },
      "minimumStableFrames": {
        "type": "integer",
        "minimum": 1
      },
      "hysteresisThreshold": {
        "oneOf": [
          {
            "type": "number",
            "minimum": 0
          },
          {
            "type": "null"
          }
        ]
      },
      "reason": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "ClosedLoopContext": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "frameId",
      "detectionEventId",
      "targetPlatformId",
      "affectedLinkId"
    ],
    "properties": {
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "detectionEventId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "affectedLinkId": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "JammingDecision": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "decisionId",
      "runId",
      "frameId",
      "detectionEventId",
      "targetPlatformId",
      "jammerId",
      "affectedLinkId",
      "action",
      "linkStatus",
      "effectiveFrameId",
      "reason"
    ],
    "properties": {
      "decisionId": {
        "type": "string",
        "minLength": 1
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-"
      },
      "frameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "detectionEventId": {
        "type": "string",
        "minLength": 1
      },
      "targetPlatformId": {
        "type": "string",
        "minLength": 1
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "affectedLinkId": {
        "type": "string",
        "minLength": 1
      },
      "action": {
        "enum": [
          "START",
          "STOP"
        ]
      },
      "linkStatus": {
        "enum": [
          "UP",
          "DEGRADED",
          "DOWN"
        ]
      },
      "effectiveFrameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "reason": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "SensorStatusData": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "type",
      "time",
      "sensorId",
      "platformId",
      "active"
    ],
    "properties": {
      "type": {
        "const": "SENSOR_STATUS"
      },
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sensorId": {
        "type": "string",
        "minLength": 1
      },
      "platformId": {
        "type": "string",
        "minLength": 1
      },
      "active": {
        "type": "boolean"
      },
      "scanCoveragePercent": {
        "type": "number",
        "minimum": 0,
        "maximum": 100
      }
    }
  },
  "JammingDecisionEvent": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "type",
      "decision"
    ],
    "properties": {
      "type": {
        "const": "JAMMING_DECISION"
      },
      "decision": {
        "$ref": "#/components/schemas/JammingDecision"
      }
    }
  },
  "JammingParameterSet": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "version",
      "effectiveFrameId",
      "parameters"
    ],
    "properties": {
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "effectiveFrameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "parameters": {
        "$ref": "#/components/schemas/JammingCommand"
      },
      "detectionRangeM": {
        "type": "number",
        "exclusiveMinimum": 0,
        "description": "参数同步探测范围（合同米），界面按 km 1–100 编辑；旧请求缺省不含该字段仍兼容。"
      }
    }
  },
  "SyncResult": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "jammerId",
      "parameterVersion",
      "configParameterVersion",
      "nodeParameterVersion",
      "engineSync",
      "uiParameterVersion",
      "effectiveFrameId",
      "effectiveSimulationTime",
      "status",
      "jammerStatus"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "parameterVersion": {
        "type": "integer",
        "minimum": 1
      },
      "configParameterVersion": {
        "type": "integer",
        "minimum": 1
      },
      "nodeParameterVersion": {
        "type": "integer",
        "minimum": 1
      },
      "engineSync": {
        "const": "NOT_CONNECTED",
        "description": "真实引擎同步状态：当前恒为未接入，不伪造插件版本或同步回执。"
      },
      "uiParameterVersion": {
        "type": "integer",
        "minimum": 1
      },
      "effectiveFrameId": {
        "type": "string",
        "pattern": "^F-"
      },
      "effectiveSimulationTime": {
        "type": "number",
        "minimum": 0
      },
      "status": {
        "const": "LOCAL_ACCEPTED"
      },
      "jammerStatus": {
        "$ref": "#/components/schemas/JammerStatusData"
      },
      "detectionRangeM": {
        "type": "number",
        "minimum": 0,
        "description": "回显本次实际接受的参数同步探测范围（合同米）；旧响应缺省不含该字段。"
      }
    }
  },
  "PostapiV1TasksTaskIdJammersJammerIdParametersRequest": {
    "$ref": "#/components/schemas/JammingParameterSet"
  },
  "PostapiV1TasksTaskIdJammersJammerIdParametersResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/SyncResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "JammerRuntimeParameters": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "jammerId",
      "version",
      "detectionRangeM"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "detectionRangeM": {
        "type": "number",
        "minimum": 0,
        "description": "本地接受的参数同步探测范围（合同米）。"
      },
      "style": {
        "type": "string",
        "enum": [
          "BARRAGE",
          "SPOT"
        ],
        "description": "干扰样式（宽带压制/瞄准式）；缺省表示未设置。"
      },
      "elevation": {
        "type": "number",
        "minimum": -10,
        "maximum": 60,
        "description": "干扰天线俯仰角（度）；缺省表示未设置。"
      },
      "plannedStartFrame": {
        "type": "integer",
        "minimum": 0,
        "description": "计划启动帧序号；缺省表示未配置。"
      },
      "plannedStopFrame": {
        "type": "integer",
        "minimum": 0,
        "description": "计划停止帧序号；缺省表示未配置。"
      }
    }
  },
  "JammerPlanSaveRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "style",
      "elevation"
    ],
    "properties": {
      "style": {
        "type": "string",
        "enum": [
          "BARRAGE",
          "SPOT"
        ]
      },
      "elevation": {
        "type": "number",
        "minimum": -10,
        "maximum": 60
      },
      "plannedStartFrame": {
        "type": "integer",
        "minimum": 0
      },
      "plannedStopFrame": {
        "type": "integer",
        "minimum": 0
      }
    }
  },
  "JammerPlanSaved": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "jammerId",
      "style",
      "elevation",
      "storage"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "pattern": "^TASK-"
      },
      "jammerId": {
        "type": "string",
        "minLength": 1
      },
      "style": {
        "type": "string",
        "enum": [
          "BARRAGE",
          "SPOT"
        ]
      },
      "elevation": {
        "type": "number",
        "minimum": -10,
        "maximum": 60
      },
      "plannedStartFrame": {
        "type": "integer",
        "minimum": 0
      },
      "plannedStopFrame": {
        "type": "integer",
        "minimum": 0
      },
      "storage": {
        "const": "LOCAL_RUN"
      }
    }
  },
  "GetapiV1TasksTaskIdJammersJammerIdParametersResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/JammerRuntimeParameters"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1TasksTaskIdJammersJammerIdPlanRequest": {
    "$ref": "#/components/schemas/JammerPlanSaveRequest"
  },
  "PutapiV1TasksTaskIdJammersJammerIdPlanResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/JammerPlanSaved"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "BackupList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/BackupRecord"
    }
  },
  "GetapiV1AdminBackupsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/BackupList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "LogoutRequest": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "confirm": {
        "const": true
      }
    },
    "required": [
      "confirm"
    ]
  },
  "GetapiV1AuthSessionResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuthResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AuthLogoutResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/AuthResult"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1AuthLogoutRequest": {
    "$ref": "#/components/schemas/LogoutRequest"
  },
  "MasterDataEntry": {
    "oneOf": [
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "key",
          "valueType",
          "value"
        ],
        "properties": {
          "key": {
            "type": "string",
            "minLength": 1,
            "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,63}$"
          },
          "valueType": {
            "const": "TEXT"
          },
          "value": {
            "type": "string",
            "minLength": 1,
            "pattern": "\\S",
            "maxLength": 1000
          }
        }
      },
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "key",
          "valueType",
          "value"
        ],
        "properties": {
          "key": {
            "type": "string",
            "minLength": 1,
            "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,63}$"
          },
          "valueType": {
            "const": "BOOLEAN"
          },
          "value": {
            "type": "boolean"
          }
        }
      },
      {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "key",
          "valueType",
          "value"
        ],
        "properties": {
          "key": {
            "type": "string",
            "minLength": 1,
            "pattern": "^[A-Za-z][A-Za-z0-9_.-]{0,63}$"
          },
          "valueType": {
            "const": "NUMBER"
          },
          "value": {
            "type": "number"
          },
          "unit": {
            "type": "string",
            "maxLength": 24
          },
          "minimum": {
            "type": "number"
          },
          "maximum": {
            "type": "number"
          }
        }
      }
    ]
  },
  "MasterDataContent": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "name",
      "description",
      "entries"
    ],
    "properties": {
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S",
        "maxLength": 80
      },
      "description": {
        "type": "string",
        "maxLength": 1000
      },
      "entries": {
        "type": "array",
        "minItems": 1,
        "maxItems": 100,
        "items": {
          "$ref": "#/components/schemas/MasterDataEntry"
        }
      }
    }
  },
  "MasterDataWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/MasterData"
      },
      {
        "required": [
          "content"
        ],
        "properties": {
          "kind": {
            "enum": [
              "COMMUNICATION_SYSTEM",
              "PARAMETER_DICTIONARY",
              "ENUMERATION"
            ]
          }
        }
      },
      {
        "if": {
          "required": [
            "kind"
          ],
          "properties": {
            "kind": {
              "enum": [
                "COMMUNICATION_SYSTEM",
                "PARAMETER_DICTIONARY"
              ]
            }
          }
        },
        "then": {
          "properties": {
            "content": {
              "properties": {
                "entries": {
                  "items": {
                    "not": {
                      "required": [
                        "key"
                      ],
                      "properties": {
                        "key": {
                          "enum": [
                            "frequencyMinMHz",
                            "frequencyMaxMHz",
                            "bandwidth",
                            "bandwidthMHz",
                            "txPower",
                            "txPowerW",
                            "dataRate",
                            "dataRateMbps",
                            "modulation",
                            "berThreshold"
                          ]
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    ],
    "description": "写入必须提供真实内容；通信体制和参数字典不得写入设备固有参数键，枚举仍可保存受控文本选项。运行时额外校验条目键唯一、数值在声明范围内、枚举值唯一且仅文本。旧只读元数据允许缺少 content。"
  },
  "MasterDataReference": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "dataId",
      "dataVersion",
      "targetType",
      "targetId",
      "targetVersion"
    ],
    "properties": {
      "dataId": {
        "type": "string",
        "minLength": 1,
        "not": {
          "enum": [
            ".",
            ".."
          ]
        }
      },
      "dataVersion": {
        "type": "integer",
        "minimum": 1
      },
      "targetType": {
        "enum": [
          "SCENARIO",
          "TEMPLATE"
        ]
      },
      "targetId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "targetVersion": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      }
    }
  },
  "MasterDataTarget": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "targetType",
      "targetId",
      "targetVersion",
      "name"
    ],
    "properties": {
      "targetType": {
        "enum": [
          "SCENARIO",
          "TEMPLATE"
        ]
      },
      "targetId": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "targetVersion": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "pattern": "\\S"
      }
    }
  },
  "MasterDataDetails": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "dataId",
      "history",
      "references"
    ],
    "properties": {
      "dataId": {
        "type": "string",
        "minLength": 1,
        "not": {
          "enum": [
            ".",
            ".."
          ]
        }
      },
      "history": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/MasterData"
        }
      },
      "references": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/MasterDataReference"
        },
        "uniqueItems": true
      }
    }
  },
  "MasterDataTargetList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/MasterDataTarget"
    },
    "uniqueItems": true
  },
  "GetapiV1AdminMasterDataTargetsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterDataTargetList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "GetapiV1AdminMasterDataDataIdDetailsResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterDataDetails"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminMasterDataDataIdReferenceResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MasterDataDetails"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PutapiV1AdminMasterDataDataIdReferenceRequest": {
    "$ref": "#/components/schemas/MasterDataReference"
  },
  "TaskPhase": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "id",
      "name",
      "startTimeS",
      "endTimeS"
    ],
    "properties": {
      "id": {
        "type": "string",
        "pattern": "^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$"
      },
      "name": {
        "type": "string",
        "minLength": 1,
        "maxLength": 80
      },
      "startTimeS": {
        "type": "number",
        "minimum": 0
      },
      "endTimeS": {
        "type": "number",
        "exclusiveMinimum": 0
      }
    }
  },
  "RoleProfileMenuPaths": {
    "type": "array",
    "minItems": 0,
    "uniqueItems": true,
    "items": {
      "type": "string",
      "enum": [
        "/situation",
        "/scenarios",
        "/reports",
        "/replays",
        "/blueprint",
        "/interactions",
        "/traceability",
        "/admin/data-exchange",
        "/admin",
        "/admin?section=equipment-library",
        "/admin?section=scenario-templates",
        "/admin?section=audit-logs",
        "/admin?section=master-data",
        "/admin?section=database-backup",
        "/admin?section=simulation-data",
        "/admin?section=runtime-status"
      ]
    }
  },
  "RoleProfileWrite": {
    "allOf": [
      {
        "$ref": "#/components/schemas/RoleProfile"
      },
      {
        "properties": {
          "menuPaths": {
            "allOf": [
              {
                "$ref": "#/components/schemas/RoleProfileMenuPaths"
              },
              {
                "minItems": 1
              }
            ]
          }
        }
      }
    ]
  },
  "AccessControlConfigWrite": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "version",
      "profiles",
      "assignments"
    ],
    "properties": {
      "version": {
        "type": "integer",
        "minimum": 1
      },
      "profiles": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/RoleProfileWrite"
        },
        "maxItems": 100,
        "uniqueItems": true
      },
      "assignments": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/RoleAssignment"
        },
        "maxItems": 1000,
        "uniqueItems": true
      }
    }
  },
  "QualityScope": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "taskId",
      "runId",
      "scenarioId",
      "revision",
      "startedAt"
    ],
    "properties": {
      "taskId": {
        "type": "string",
        "minLength": 1,
        "pattern": "^TASK-[A-Za-z0-9][A-Za-z0-9._-]*$"
      },
      "runId": {
        "type": "string",
        "minLength": 1,
        "pattern": "^RUN-[A-Za-z0-9][A-Za-z0-9._-]*$"
      },
      "scenarioId": {
        "type": "string",
        "minLength": 1,
        "pattern": "^SCN-"
      },
      "revision": {
        "type": "integer",
        "minimum": 1,
        "maximum": 9007199254740991
      },
      "startedAt": {
        "type": "string",
        "format": "date-time"
      }
    }
  },
  "QualityLosses": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "freeSpaceLossDb",
      "seaMultipathLossDb",
      "atmosphericLossDb",
      "cloudRainLossDb",
      "jammingLossDb",
      "totalLossDb"
    ],
    "properties": {
      "freeSpaceLossDb": {
        "type": "number"
      },
      "seaMultipathLossDb": {
        "type": "number"
      },
      "atmosphericLossDb": {
        "type": "number"
      },
      "cloudRainLossDb": {
        "type": "number"
      },
      "jammingLossDb": {
        "type": "number"
      },
      "totalLossDb": {
        "type": "number"
      }
    }
  },
  "QualitySample": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "time",
      "sourcePlatform",
      "destPlatform",
      "linkType",
      "frequency",
      "bandwidth",
      "distance",
      "txPower",
      "txAntennaGain",
      "rxAntennaGain",
      "pathLoss",
      "jammingPower",
      "receivedPower",
      "snr",
      "modulation",
      "ber",
      "linkStatus",
      "berThreshold",
      "dataRate",
      "linkId",
      "frameId",
      "jsrDb"
    ],
    "properties": {
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sourcePlatform": {
        "type": "string",
        "minLength": 1
      },
      "destPlatform": {
        "type": "string",
        "minLength": 1
      },
      "linkType": {
        "type": "string",
        "enum": [
          "SAT",
          "MICROWAVE",
          "DATALINK",
          "LASER",
          "FIBER"
        ]
      },
      "frequency": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "bandwidth": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "distance": {
        "type": "number",
        "minimum": 0
      },
      "txPower": {
        "type": "number",
        "minimum": 0
      },
      "txAntennaGain": {
        "type": "number"
      },
      "rxAntennaGain": {
        "type": "number"
      },
      "pathLoss": {
        "type": "number"
      },
      "jammingPower": {
        "type": "number"
      },
      "receivedPower": {
        "type": "number"
      },
      "snr": {
        "type": "number"
      },
      "modulation": {
        "enum": [
          "BPSK",
          "QPSK",
          "OOK"
        ]
      },
      "ber": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "linkStatus": {
        "enum": [
          "UP",
          "DOWN"
        ]
      },
      "berThreshold": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "dataRate": {
        "type": "number",
        "minimum": 0
      },
      "jsrDb": {
        "type": "number"
      },
      "latencyMs": {
        "type": "number",
        "minimum": 0,
        "description": "端到端时延（ms）；引擎提供时展示。"
      },
      "availabilityPercent": {
        "type": "number",
        "minimum": 0,
        "maximum": 100,
        "description": "链路可用率（%）；引擎提供时展示。"
      },
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "frameId": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "losses": {
        "$ref": "#/components/schemas/QualityLosses"
      },
      "interferenceActive": {
        "type": "boolean"
      }
    },
    "x-source": "SRS §3.5.4"
  },
  "QualityDataset": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "schemaVersion",
      "scope",
      "source",
      "expectedStepS",
      "samples",
      "switchEvents"
    ],
    "properties": {
      "schemaVersion": {
        "const": "1.0"
      },
      "scope": {
        "$ref": "#/components/schemas/QualityScope"
      },
      "source": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "kind",
          "fileName",
          "sha256",
          "importedAt",
          "frameIdKind"
        ],
        "properties": {
          "kind": {
            "const": "FILE_IMPORT"
          },
          "fileName": {
            "type": "string",
            "minLength": 1,
            "maxLength": 255
          },
          "sha256": {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$"
          },
          "importedAt": {
            "type": "string",
            "format": "date-time"
          },
          "frameIdKind": {
            "enum": [
              "PROVIDED",
              "IMPORT_SEQUENCE"
            ]
          },
          "switchEventsProvided": {
            "type": "boolean",
            "description": "是否明确提供切换事件集合；未提供不能统计为零次。"
          }
        }
      },
      "expectedStepS": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "samples": {
        "type": "array",
        "maxItems": 100000,
        "items": {
          "$ref": "#/components/schemas/QualitySample"
        }
      },
      "switchEvents": {
        "type": "array",
        "maxItems": 100000,
        "items": {
          "$ref": "#/components/schemas/QualitySwitchEvent"
        }
      }
    }
  },
  "QualityDatasetOrNull": {
    "anyOf": [
      {
        "$ref": "#/components/schemas/QualityDataset"
      },
      {
        "const": null
      }
    ]
  },
  "QualityDatasetUpdate": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "kind",
      "scope",
      "sourceSha256",
      "sampleCount"
    ],
    "properties": {
      "kind": {
        "const": "QUALITY_UPDATED"
      },
      "scope": {
        "$ref": "#/components/schemas/QualityScope"
      },
      "sourceSha256": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "sampleCount": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      }
    }
  },
  "QualityImportRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "scope",
      "fileName",
      "format",
      "text"
    ],
    "properties": {
      "scope": {
        "$ref": "#/components/schemas/QualityScope"
      },
      "fileName": {
        "type": "string",
        "minLength": 1,
        "maxLength": 255
      },
      "format": {
        "enum": [
          "JSON",
          "CSV"
        ]
      },
      "text": {
        "type": "string",
        "minLength": 1,
        "maxLength": 4194304
      }
    }
  },
  "GetapiV1SimulationsRunIdQualityResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/QualityDatasetOrNull"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1SimulationsRunIdQualityResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/QualityDataset"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "PostapiV1SimulationsRunIdQualityRequest": {
    "$ref": "#/components/schemas/QualityImportRequest"
  },
  "QualitySwitchEvent": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "eventId",
      "frameId",
      "time",
      "type",
      "direction",
      "oldLinkId",
      "newLinkId",
      "oldBer",
      "newBer",
      "stabilityFrames",
      "minimumStableFrames",
      "hysteresisSatisfied",
      "cooldownRemainingS",
      "decision",
      "reason",
      "dedupeKey"
    ],
    "properties": {
      "eventId": {
        "type": "string",
        "minLength": 1
      },
      "frameId": {
        "type": "string",
        "minLength": 1
      },
      "time": {
        "type": "number",
        "minimum": 0
      },
      "sourceRegistryTime": {
        "type": "number",
        "minimum": 0
      },
      "type": {
        "const": "LINK_SWITCH"
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "oldLinkId": {
        "type": "string",
        "minLength": 1
      },
      "newLinkId": {
        "type": "string",
        "minLength": 1
      },
      "oldBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "newBer": {
        "type": "number",
        "minimum": 0,
        "maximum": 1
      },
      "stabilityFrames": {
        "type": "integer",
        "minimum": 0
      },
      "minimumStableFrames": {
        "type": "integer",
        "minimum": 1
      },
      "hysteresisSatisfied": {
        "type": "boolean"
      },
      "cooldownRemainingS": {
        "type": "number",
        "minimum": 0
      },
      "decision": {
        "enum": [
          "ACCEPTED",
          "REJECTED"
        ]
      },
      "reason": {
        "type": "string"
      },
      "dedupeKey": {
        "type": "string"
      }
    }
  },
  "EngineRoute": {
    "type": "object",
    "required": [
      "pathId",
      "direction",
      "sourceName",
      "targetName",
      "sourcePlatformId",
      "targetPlatformId",
      "transTypes",
      "nodes"
    ],
    "properties": {
      "pathId": {
        "type": "string",
        "minLength": 1
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "sourceName": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetName": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourcePlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetPlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "transTypes": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "nodes": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "platformName",
            "platformId",
            "inPort",
            "outPort"
          ],
          "properties": {
            "platformName": {
              "type": [
                "string",
                "null"
              ]
            },
            "platformId": {
              "type": [
                "string",
                "null"
              ]
            },
            "inPort": {
              "type": [
                "string",
                "null"
              ]
            },
            "outPort": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        }
      },
      "parameters": {
        "type": "object",
        "required": [
          "delay",
          "transFrequency",
          "dataContent"
        ],
        "properties": {
          "delay": {
            "type": [
              "number",
              "null"
            ]
          },
          "transFrequency": {
            "type": [
              "number",
              "null"
            ]
          },
          "dataContent": {
            "type": [
              "number",
              "null"
            ]
          }
        },
        "description": "Raw upstream path parameters; units are unconfirmed. Do not derive durations or traffic statistics."
      }
    }
  },
  "EngineRouteSwitch": {
    "type": "object",
    "required": [
      "pathId",
      "direction",
      "sourceName",
      "targetName",
      "sourcePlatformId",
      "targetPlatformId",
      "transTypes",
      "nodes",
      "oldPathId",
      "oldNodes",
      "reasons"
    ],
    "properties": {
      "pathId": {
        "type": "string",
        "minLength": 1
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "sourceName": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetName": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourcePlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetPlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "transTypes": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "nodes": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "platformName",
            "platformId",
            "inPort",
            "outPort"
          ],
          "properties": {
            "platformName": {
              "type": [
                "string",
                "null"
              ]
            },
            "platformId": {
              "type": [
                "string",
                "null"
              ]
            },
            "inPort": {
              "type": [
                "string",
                "null"
              ]
            },
            "outPort": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        }
      },
      "oldPathId": {
        "type": [
          "string",
          "null"
        ]
      },
      "oldNodes": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "platformName",
            "platformId",
            "inPort",
            "outPort"
          ],
          "properties": {
            "platformName": {
              "type": [
                "string",
                "null"
              ]
            },
            "platformId": {
              "type": [
                "string",
                "null"
              ]
            },
            "inPort": {
              "type": [
                "string",
                "null"
              ]
            },
            "outPort": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        }
      },
      "reasons": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "linkId",
            "reasons"
          ],
          "properties": {
            "linkId": {
              "type": [
                "string",
                "null"
              ]
            },
            "reasons": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          }
        }
      },
      "parameters": {
        "type": "object",
        "required": [
          "delay",
          "transFrequency",
          "dataContent"
        ],
        "properties": {
          "delay": {
            "type": [
              "number",
              "null"
            ]
          },
          "transFrequency": {
            "type": [
              "number",
              "null"
            ]
          },
          "dataContent": {
            "type": [
              "number",
              "null"
            ]
          }
        },
        "description": "Raw upstream path parameters; units are unconfirmed. Do not derive durations or traffic statistics."
      }
    }
  },
  "EngineLinkSegment": {
    "type": "object",
    "required": [
      "linkId",
      "linkIds",
      "sourceName",
      "sourcePlatformId",
      "sourcePort",
      "targetName",
      "targetPlatformId",
      "targetPort",
      "engineStatus",
      "error",
      "status",
      "distanceM",
      "losses",
      "quality",
      "inputTrace"
    ],
    "properties": {
      "linkId": {
        "type": "string",
        "minLength": 1
      },
      "linkIds": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "sourceName": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourcePlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourcePort": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetName": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetPlatformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "targetPort": {
        "type": [
          "string",
          "null"
        ]
      },
      "engineStatus": {
        "type": [
          "string",
          "null"
        ]
      },
      "error": {
        "type": [
          "string",
          "null"
        ]
      },
      "status": {
        "enum": [
          "UP",
          "DEGRADED",
          "DOWN",
          "UNKNOWN"
        ]
      },
      "distanceM": {
        "type": [
          "number",
          "null"
        ]
      },
      "losses": {
        "type": "object",
        "required": [
          "freeSpaceDb",
          "seaMultipathDb",
          "atmosphericDb",
          "cloudRainDb",
          "jammingDb",
          "totalDb"
        ],
        "properties": {
          "freeSpaceDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "seaMultipathDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "atmosphericDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "cloudRainDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "jammingDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "totalDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "rainDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "cloudDb": {
            "type": [
              "number",
              "null"
            ]
          }
        }
      },
      "quality": {
        "type": "object",
        "required": [
          "gxbDb",
          "ber",
          "rxPowerDbw",
          "rxPowerDbm"
        ],
        "properties": {
          "gxbDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "ber": {
            "type": [
              "number",
              "null"
            ]
          },
          "rxPowerDbw": {
            "type": [
              "number",
              "null"
            ]
          },
          "rxPowerDbm": {
            "type": [
              "number",
              "null"
            ]
          },
          "delay": {
            "type": [
              "number",
              "null"
            ],
            "description": "Raw upstream delay; unit unconfirmed."
          },
          "marginDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "delayMs": {
            "type": [
              "number",
              "null"
            ]
          }
        }
      },
      "inputTrace": {
        "type": "object",
        "required": [
          "eirpDbw",
          "gtDbk",
          "dataRateMbps",
          "frequencyGHz",
          "jammers"
        ],
        "properties": {
          "eirpDbw": {
            "type": [
              "number",
              "null"
            ]
          },
          "gtDbk": {
            "type": [
              "number",
              "null"
            ]
          },
          "dataRateMbps": {
            "type": [
              "number",
              "null"
            ]
          },
          "frequencyGHz": {
            "type": [
              "number",
              "null"
            ]
          },
          "jammers": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "jammerName",
                "platformId",
                "distanceM",
                "eirpDbw",
                "lossDb"
              ],
              "properties": {
                "jammerName": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "platformId": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "distanceM": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "eirpDbw": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "lossDb": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "frequencyGHz": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "powerW": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "antennaGainDbi": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "bandwidthMHz": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "spotBandwidthMHz": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "sweepDutyCycle": {
                  "type": [
                    "number",
                    "null"
                  ]
                },
                "engineMode": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            }
          },
          "bandwidthMHz": {
            "type": [
              "number",
              "null"
            ]
          },
          "peakGainDb": {
            "type": [
              "number",
              "null"
            ]
          },
          "noiseFigureDb": {
            "type": [
              "number",
              "null"
            ]
          }
        }
      }
    }
  },
  "EngineJammer": {
    "type": "object",
    "required": [
      "name",
      "platformId",
      "detectStatus",
      "deviceStatus",
      "powerW",
      "frequencyHz",
      "rangeM",
      "detections",
      "actions"
    ],
    "properties": {
      "name": {
        "type": [
          "string",
          "null"
        ]
      },
      "platformId": {
        "type": [
          "string",
          "null"
        ]
      },
      "detectStatus": {
        "type": [
          "string",
          "null"
        ]
      },
      "deviceStatus": {
        "type": [
          "string",
          "null"
        ]
      },
      "powerW": {
        "type": [
          "number",
          "null"
        ]
      },
      "frequencyHz": {
        "type": [
          "number",
          "null"
        ]
      },
      "rangeM": {
        "type": [
          "number",
          "null"
        ]
      },
      "detections": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "targetNames",
            "targetIds",
            "platformType",
            "frequencyHz",
            "probability",
            "rangeM",
            "targets"
          ],
          "properties": {
            "targetNames": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "targetIds": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "platformType": {
              "type": [
                "string",
                "null"
              ]
            },
            "frequencyHz": {
              "type": [
                "number",
                "null"
              ]
            },
            "probability": {
              "type": [
                "number",
                "null"
              ]
            },
            "rangeM": {
              "type": [
                "number",
                "null"
              ]
            },
            "targets": {
              "type": "array",
              "items": {
                "type": "object",
                "required": [
                  "name",
                  "platformId",
                  "longitude",
                  "latitude",
                  "altitudeM"
                ],
                "properties": {
                  "name": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "platformId": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "longitude": {
                    "type": [
                      "number",
                      "null"
                    ]
                  },
                  "latitude": {
                    "type": [
                      "number",
                      "null"
                    ]
                  },
                  "altitudeM": {
                    "type": [
                      "number",
                      "null"
                    ]
                  },
                  "probability": {
                    "type": [
                      "number",
                      "null"
                    ]
                  }
                }
              }
            }
          }
        }
      },
      "actions": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "action",
            "targetName",
            "targetPlatformId",
            "engineMode",
            "mode"
          ],
          "properties": {
            "action": {
              "type": [
                "string",
                "null"
              ]
            },
            "targetName": {
              "type": [
                "string",
                "null"
              ]
            },
            "targetPlatformId": {
              "type": [
                "string",
                "null"
              ]
            },
            "engineMode": {
              "type": [
                "string",
                "null"
              ]
            },
            "mode": {
              "enum": [
                "BARRAGE",
                "SPOT",
                "SWEEP",
                null
              ]
            },
            "jamFreqHz": {
              "type": [
                "number",
                "null"
              ]
            }
          }
        }
      },
      "antennaGainDbi": {
        "type": [
          "number",
          "null"
        ]
      },
      "eirpDbw": {
        "type": [
          "number",
          "null"
        ]
      },
      "freqBands": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "frequencyGHz",
            "bandwidthMHz",
            "mode",
            "engineMode"
          ],
          "properties": {
            "frequencyGHz": {
              "type": [
                "number",
                "null"
              ]
            },
            "bandwidthMHz": {
              "type": [
                "number",
                "null"
              ]
            },
            "mode": {
              "enum": [
                "BARRAGE",
                "SPOT",
                "SWEEP",
                null
              ]
            },
            "engineMode": {
              "type": [
                "string",
                "null"
              ]
            },
            "spotBandwidthMHz": {
              "type": [
                "number",
                "null"
              ]
            },
            "sweepDutyCycle": {
              "type": [
                "number",
                "null"
              ]
            }
          }
        }
      },
      "position": {
        "type": "object",
        "required": [
          "longitude",
          "latitude",
          "altitudeM"
        ],
        "properties": {
          "longitude": {
            "type": [
              "number",
              "null"
            ]
          },
          "latitude": {
            "type": [
              "number",
              "null"
            ]
          },
          "altitudeM": {
            "type": [
              "number",
              "null"
            ]
          }
        }
      },
      "engineMode": {
        "type": [
          "string",
          "null"
        ]
      },
      "bandwidthMHz": {
        "type": [
          "number",
          "null"
        ]
      },
      "spotBandwidthMHz": {
        "type": [
          "number",
          "null"
        ]
      },
      "sweepDutyCycle": {
        "type": [
          "number",
          "null"
        ]
      }
    }
  },
  "EnginePathQuality": {
    "type": "object",
    "required": [
      "pathId",
      "gxbDb",
      "ber",
      "marginDb",
      "delayMs",
      "rateBps"
    ],
    "properties": {
      "pathId": {
        "type": [
          "string",
          "null"
        ]
      },
      "gxbDb": {
        "type": [
          "number",
          "null"
        ]
      },
      "ber": {
        "type": [
          "number",
          "null"
        ]
      },
      "marginDb": {
        "type": [
          "number",
          "null"
        ]
      },
      "delayMs": {
        "type": [
          "number",
          "null"
        ]
      },
      "rateBps": {
        "type": [
          "number",
          "null"
        ]
      }
    }
  },
  "EngineCandidatePath": {
    "type": "object",
    "required": [
      "pathId",
      "nodes",
      "hops",
      "ber",
      "gxbDb",
      "marginDb",
      "delayMs",
      "rateBps"
    ],
    "properties": {
      "pathId": {
        "type": [
          "string",
          "null"
        ]
      },
      "nodes": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "platformName",
            "platformId",
            "inPort",
            "outPort"
          ],
          "properties": {
            "platformName": {
              "type": [
                "string",
                "null"
              ]
            },
            "platformId": {
              "type": [
                "string",
                "null"
              ]
            },
            "inPort": {
              "type": [
                "string",
                "null"
              ]
            },
            "outPort": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        }
      },
      "hops": {
        "type": [
          "number",
          "null"
        ]
      },
      "ber": {
        "type": [
          "number",
          "null"
        ]
      },
      "gxbDb": {
        "type": [
          "number",
          "null"
        ]
      },
      "marginDb": {
        "type": [
          "number",
          "null"
        ]
      },
      "delayMs": {
        "type": [
          "number",
          "null"
        ]
      },
      "rateBps": {
        "type": [
          "number",
          "null"
        ]
      }
    }
  },
  "EngineCandidateJammerContext": {
    "type": "object",
    "required": [
      "jammerName",
      "powerW",
      "eirpDbw",
      "jamFreqGHz",
      "jamBandwidthHz"
    ],
    "properties": {
      "jammerName": {
        "type": [
          "string",
          "null"
        ]
      },
      "powerW": {
        "type": [
          "number",
          "null"
        ]
      },
      "eirpDbw": {
        "type": [
          "number",
          "null"
        ]
      },
      "jamFreqGHz": {
        "type": [
          "number",
          "null"
        ]
      },
      "jamBandwidthHz": {
        "type": [
          "number",
          "null"
        ]
      }
    }
  },
  "EngineCandidatePathDecision": {
    "type": "object",
    "required": [
      "simTimeS",
      "uavName",
      "direction",
      "trafficTypes",
      "candidateCount",
      "candidates",
      "newSelected",
      "switchReason",
      "jammerContext"
    ],
    "properties": {
      "simTimeS": {
        "type": [
          "number",
          "null"
        ]
      },
      "uavName": {
        "type": [
          "string",
          "null"
        ]
      },
      "direction": {
        "enum": [
          "FORWARD",
          "REVERSE"
        ]
      },
      "trafficTypes": {
        "type": "array",
        "items": {
          "type": "string"
        }
      },
      "candidateCount": {
        "type": [
          "number",
          "null"
        ]
      },
      "candidates": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EngineCandidatePath"
        }
      },
      "newSelected": {
        "type": [
          "string",
          "null"
        ]
      },
      "switchReason": {
        "type": [
          "string",
          "null"
        ]
      },
      "jammerContext": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EngineCandidateJammerContext"
        }
      }
    }
  },
  "EngineFrameSnapshot": {
    "type": "object",
    "required": [
      "kind",
      "runId",
      "engineEpoch",
      "frameId",
      "simulationTime",
      "modelVersion",
      "modulation",
      "links",
      "jammers",
      "routing",
      "events",
      "initRouting"
    ],
    "properties": {
      "kind": {
        "const": "ENGINE_FRAME"
      },
      "runId": {
        "type": "string",
        "pattern": "\\S"
      },
      "engineEpoch": {
        "type": "integer",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "frameId": {
        "type": "number",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "simulationTime": {
        "type": "number",
        "minimum": 0,
        "description": "Internal simulation time in seconds. Newly ingested websocketNew frames use frame_id as seconds, retaining fractional values such as 0.25 and 12.75. Legacy sim_time_s is ignored; existing normalized archives retain their stored time."
      },
      "modelVersion": {
        "type": [
          "string",
          "null"
        ]
      },
      "modulation": {
        "type": [
          "string",
          "null"
        ]
      },
      "links": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EngineLinkSegment"
        }
      },
      "pathQuality": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EnginePathQuality"
        }
      },
      "candiPaths": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EngineCandidatePathDecision"
        }
      },
      "jammers": {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/EngineJammer"
        }
      },
      "routing": {
        "type": "object",
        "required": [
          "switches",
          "alarms"
        ],
        "properties": {
          "switches": {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/EngineRouteSwitch"
            }
          },
          "alarms": {
            "type": "array",
            "items": {
              "type": "object",
              "required": [
                "pathId",
                "linkId",
                "message"
              ],
              "properties": {
                "pathId": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "linkId": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "message": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            }
          }
        }
      },
      "events": {
        "type": "array",
        "items": {
          "type": "object",
          "required": [
            "type",
            "pathId",
            "uavNames",
            "jammerNames",
            "uavIds",
            "jammerIds"
          ],
          "properties": {
            "type": {
              "type": [
                "string",
                "null"
              ]
            },
            "pathId": {
              "type": [
                "string",
                "null"
              ]
            },
            "newPathId": { "type": ["string", "null"] },
            "oldPathId": { "type": ["string", "null"] },
            "uavNames": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "jammerNames": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "uavIds": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "jammerIds": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          }
        }
      },
      "initRouting": {
        "anyOf": [
          {
            "type": "array",
            "items": {
              "$ref": "#/components/schemas/EngineRoute"
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "wallTimeMs": {
        "type": [
          "number",
          "null"
        ],
        "description": "Raw upstream clock value in ms; clock origin unconfirmed. Not a latency measurement."
      }
    }
  },
  "EngineFrameTick": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "kind",
      "runId",
      "engineEpoch",
      "sourceFrameId",
      "simulationTime"
    ],
    "properties": {
      "kind": {
        "const": "ENGINE_FRAME_TICK"
      },
      "runId": {
        "type": "string",
        "pattern": "^RUN-.+"
      },
      "engineEpoch": {
        "type": "integer",
        "minimum": 0
      },
      "sourceFrameId": {
        "type": "number",
        "minimum": 0,
        "maximum": 9007199254740991
      },
      "simulationTime": {
        "type": "number",
        "minimum": 0
      }
    }
  },
  "SimulationFramePayload": {
    "oneOf": [
      {
        "$ref": "#/components/schemas/TelemetryFrame"
      },
      {
        "$ref": "#/components/schemas/EngineFrameTick"
      }
    ]
  },
  "LinkMetricPayload": {
    "oneOf": [
      {
        "type": "array",
        "items": {
          "$ref": "#/components/schemas/LinkStatusSummary"
        }
      },
      {
        "$ref": "#/components/schemas/QualityDatasetUpdate"
      },
      {
        "$ref": "#/components/schemas/EngineFrameSnapshot"
      }
    ]
  },
  "MissionRecoveryStatus": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "message",
      "canStop"
    ],
    "properties": {
      "runId": {
        "type": "string",
        "minLength": 1
      },
      "scenarioId": {
        "type": "string",
        "minLength": 1
      },
      "pid": {
        "type": "integer",
        "minimum": 1
      },
      "canStop": {
        "type": "boolean"
      },
      "message": {
        "type": "string",
        "minLength": 1
      }
    }
  },
  "MissionRecoveryStopRequest": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "runId"
    ],
    "properties": {
      "runId": {
        "type": "string",
        "pattern": "^RUN-[A-Za-z0-9][A-Za-z0-9._-]*$"
      }
    }
  },
  "MissionRecoveryList": {
    "type": "array",
    "items": {
      "$ref": "#/components/schemas/MissionRecoveryStatus"
    }
  },
  "StopMissionRecoveryRequest": {
    "$ref": "#/components/schemas/MissionRecoveryStopRequest"
  },
  "GetMissionRecoveryResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MissionRecoveryList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  },
  "StopMissionRecoveryResponse": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "ok",
      "data",
      "meta"
    ],
    "properties": {
      "ok": {
        "const": true
      },
      "data": {
        "$ref": "#/components/schemas/MissionRecoveryList"
      },
      "meta": {
        "$ref": "#/components/schemas/Meta"
      }
    }
  }
}
)
